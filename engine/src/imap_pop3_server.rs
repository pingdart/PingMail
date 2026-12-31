use crate::db::{AuthMailbox, EngineDb, MessageRecord};
use crate::security;
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

struct LoginRateLimiter {
    attempts: Mutex<HashMap<String, (Instant, u32)>>,
}

impl LoginRateLimiter {
    fn new() -> Self {
        Self {
            attempts: Mutex::new(HashMap::new()),
        }
    }

    fn check_and_record(&self, ip: &str, success: bool) -> bool {
        let Ok(mut map) = self.attempts.lock() else { return true; };
        let now = Instant::now();
        if success {
            map.remove(ip);
            return true;
        }
        let entry = map.entry(ip.to_string()).or_insert((now, 0));
        if now.duration_since(entry.0) >= Duration::from_secs(60) {
            *entry = (now, 1);
            return true;
        }
        entry.1 += 1;
        entry.1 <= 10
    }

    fn is_blocked(&self, ip: &str) -> bool {
        let Ok(map) = self.attempts.lock() else { return false; };
        if let Some((since, count)) = map.get(ip) {
            if Instant::now().duration_since(*since) < Duration::from_secs(60) && *count >= 10 {
                return true;
            }
        }
        false
    }
}

pub fn spawn_imap_listener(
    name: &'static str,
    addr: String,
    implicit_tls: bool,
    db: EngineDb,
    tls: Option<Arc<ServerConfig>>,
    running: Arc<AtomicBool>,
    failed_listeners: Arc<Mutex<Vec<String>>>,
) {
    if implicit_tls && tls.is_none() {
        eprintln!(
            "{{\"level\":\"warn\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"msg\":\"TLS cert/key not configured; IMAPS listener on {addr} not started\"}}"
        );
        return;
    }

    let listener = match TcpListener::bind(&addr) {
        Ok(l) => {
            println!(
                "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"msg\":\"IMAP listener bound\"}}"
            );
            l
        }
        Err(e) => {
            eprintln!(
                "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"error\":\"{e}\"}}"
            );
            if let Ok(mut g) = failed_listeners.lock() {
                g.push(format!("{name} ({addr}): {e}"));
            }
            return;
        }
    };

    let limiter = Arc::new(LoginRateLimiter::new());
    thread::spawn(move || {
        for incoming in listener.incoming() {
            if !running.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = incoming else { continue; };
            let db_c = db.clone();
            let tls_c = tls.clone();
            let lim_c = limiter.clone();
            thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(120)));
                let peer_ip = stream.peer_addr().map(|a| a.ip().to_string()).unwrap_or_default();
                if security::is_ip_blocked(&peer_ip) {
                    return;
                }
                if implicit_tls {
                    if let Some(cfg) = tls_c {
                        if let Ok(conn) = ServerConnection::new(cfg) {
                            let mut tls_stream = StreamOwned::new(conn, stream);
                            handle_imap_session(&mut tls_stream, &peer_ip, &db_c, &lim_c, true, false);
                        }
                    }
                } else {
                    let mut plain = stream;
                    let upgrade = handle_imap_session(&mut plain, &peer_ip, &db_c, &lim_c, true, tls_c.is_some());
                    if upgrade {
                        if let Some(cfg) = tls_c {
                            if let Ok(conn) = ServerConnection::new(cfg) {
                                let mut tls_stream = StreamOwned::new(conn, plain);
                                handle_imap_session(&mut tls_stream, &peer_ip, &db_c, &lim_c, false, false);
                            }
                        }
                    }
                }
            });
        }
    });
}

fn handle_imap_session<S: Read + Write>(
    stream: &mut S,
    peer_ip: &str,
    db: &EngineDb,
    limiter: &LoginRateLimiter,
    send_greeting: bool,
    starttls_available: bool,
) -> bool {
    if send_greeting {
        let _ = write_line(stream, "* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] PingMail IMAP4rev1 ready");
    }
    let mut reader = BufReader::new(stream);
    let mut authed: Option<AuthMailbox> = None;
    let mut selected_folder: Option<String> = None;
    let mut deleted_ids: HashSet<String> = HashSet::new();

    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => return false,
            Ok(_) => {}
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(3, ' ');
        let tag = parts.next().unwrap_or("*").to_string();
        let cmd_raw = parts.next().unwrap_or("");
        let args = parts.next().unwrap_or("").trim();
        let mut cmd = cmd_raw.to_ascii_uppercase();
        let mut is_uid = false;
        let mut actual_args = args.to_string();

        if cmd == "UID" {
            is_uid = true;
            let mut sub = args.splitn(2, ' ');
            cmd = sub.next().unwrap_or("").to_ascii_uppercase();
            actual_args = sub.next().unwrap_or("").trim().to_string();
        }

        match cmd.as_str() {
            "CAPABILITY" => {
                let cap = if starttls_available {
                    "* CAPABILITY IMAP4rev1 STARTTLS AUTH=PLAIN"
                } else {
                    "* CAPABILITY IMAP4rev1 AUTH=PLAIN"
                };
                let _ = write_line(reader.get_mut(), cap);
                let _ = write_line(reader.get_mut(), &format!("{tag} OK CAPABILITY completed"));
            }
            "STARTTLS" if starttls_available => {
                let _ = write_line(reader.get_mut(), &format!("{tag} OK Begin TLS negotiation now"));
                return true;
            }
            "NOOP" => {
                let _ = write_line(reader.get_mut(), &format!("{tag} OK NOOP completed"));
            }
            "LOGOUT" => {
                let _ = write_line(reader.get_mut(), "* BYE PingMail IMAP4rev1 Server logging out");
                let _ = write_line(reader.get_mut(), &format!("{tag} OK LOGOUT completed"));
                return false;
            }
            "LOGIN" => {
                if limiter.is_blocked(peer_ip) {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO [LIMIT] Too many failed login attempts"));
                    continue;
                }
                let tokens = parse_imap_args(&actual_args);
                if tokens.len() < 2 {
                    let _ = write_line(reader.get_mut(), &format!("{tag} BAD LOGIN requires username and password"));
                    continue;
                }
                if let Some(mb) = db.verify_mailbox_credentials(&tokens[0], &tokens[1]) {
                    limiter.check_and_record(peer_ip, true);
                    authed = Some(mb);
                    let _ = write_line(reader.get_mut(), &format!("{tag} OK LOGIN completed"));
                } else {
                    limiter.check_and_record(peer_ip, false);
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO [AUTHENTICATIONFAILED] Invalid credentials"));
                }
            }
            "LIST" | "LSUB" => {
                let Some(ref mb) = authed else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Authentication required"));
                    continue;
                };
                let folders = db.list_folders(&mb.id);
                for f in folders {
                    let _ = write_line(reader.get_mut(), &format!("* LIST (\\HasNoChildren) \"/\" \"{}\"", f.name));
                }
                let _ = write_line(reader.get_mut(), &format!("{tag} OK LIST completed"));
            }
            "SELECT" | "EXAMINE" => {
                let Some(ref mb) = authed else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Authentication required"));
                    continue;
                };
                let folder_name = unquote(actual_args.trim());
                let folders = db.list_folders(&mb.id);
                let Some(folder) = folders.into_iter().find(|f| f.name.eq_ignore_ascii_case(&folder_name)) else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO [NONEXISTENT] Mailbox does not exist"));
                    continue;
                };
                let msgs = db.list_folder_messages(&mb.id, &folder.name);
                selected_folder = Some(folder.name.clone());
                deleted_ids.clear();
                let _ = write_line(reader.get_mut(), "* FLAGS (\\Seen \\Flagged \\Deleted)");
                let _ = write_line(reader.get_mut(), &format!("* {} EXISTS", msgs.len()));
                let _ = write_line(reader.get_mut(), "* 0 RECENT");
                let _ = write_line(reader.get_mut(), &format!("* OK [UIDVALIDITY {}] UIDs valid", folder.uid_validity));
                let _ = write_line(reader.get_mut(), &format!("* OK [UIDNEXT {}] Predicted next UID", folder.uid_next));
                let _ = write_line(reader.get_mut(), &format!("{tag} OK [READ-WRITE] {cmd} completed"));
            }
            "FETCH" => {
                let (Some(ref mb), Some(ref folder)) = (&authed, &selected_folder) else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Select a mailbox first"));
                    continue;
                };
                let mut sp = actual_args.splitn(2, ' ');
                let seq_spec = sp.next().unwrap_or("");
                let items_spec = sp.next().unwrap_or("FLAGS").to_ascii_uppercase();
                let msgs = db.list_folder_messages(&mb.id, folder);
                let selected = filter_seq_or_uid(&msgs, seq_spec, is_uid);

                for (seq, m) in selected {
                    let flags_str = format_imap_flags(m, deleted_ids.contains(&m.id));
                    if items_spec.contains("BODY[]") || items_spec.contains("RFC822") && !items_spec.contains("RFC822.SIZE") {
                        let raw = fs::read(&m.blob_path).unwrap_or_default();
                        let header = format!(
                            "* {seq} FETCH (UID {} FLAGS ({flags_str}) BODY[] {{{}}}",
                            m.imap_uid,
                            raw.len()
                        );
                        let _ = write_line(reader.get_mut(), &header);
                        let _ = reader.get_mut().write_all(&raw);
                        let _ = write_line(reader.get_mut(), ")");
                    } else if items_spec.contains("HEADER") {
                        let raw = fs::read(&m.blob_path).unwrap_or_default();
                        let raw_s = String::from_utf8_lossy(&raw);
                        let hdr = raw_s.split("\r\n\r\n").next().unwrap_or(&raw_s);
                        let hdr_bytes = format!("{hdr}\r\n\r\n").into_bytes();
                        let header = format!(
                            "* {seq} FETCH (UID {} FLAGS ({flags_str}) BODY[HEADER] {{{}}}",
                            m.imap_uid,
                            hdr_bytes.len()
                        );
                        let _ = write_line(reader.get_mut(), &header);
                        let _ = reader.get_mut().write_all(&hdr_bytes);
                        let _ = write_line(reader.get_mut(), ")");
                    } else {
                        let _ = write_line(
                            reader.get_mut(),
                            &format!(
                                "* {seq} FETCH (UID {} FLAGS ({flags_str}) RFC822.SIZE {})",
                                m.imap_uid, m.size_bytes
                            ),
                        );
                    }
                }
                let _ = write_line(reader.get_mut(), &format!("{tag} OK FETCH completed"));
            }
            "STORE" => {
                let (Some(ref mb), Some(ref folder)) = (&authed, &selected_folder) else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Select a mailbox first"));
                    continue;
                };
                let mut sp = actual_args.splitn(3, ' ');
                let seq_spec = sp.next().unwrap_or("");
                let action = sp.next().unwrap_or("").to_ascii_uppercase();
                let flag_val = sp.next().unwrap_or("").to_ascii_uppercase();
                let msgs = db.list_folder_messages(&mb.id, folder);
                let selected = filter_seq_or_uid(&msgs, seq_spec, is_uid);

                for (seq, m) in selected {
                    let add = action.starts_with('+');
                    let remove = action.starts_with('-');
                    if flag_val.contains("\\SEEN") {
                        let seen = if add { true } else if remove { false } else { true };
                        let _ = db.set_message_seen(&mb.id, &m.id, seen);
                    }
                    if flag_val.contains("\\DELETED") {
                        if add {
                            deleted_ids.insert(m.id.clone());
                        } else if remove {
                            deleted_ids.remove(&m.id);
                        }
                    }
                    let _ = write_line(
                        reader.get_mut(),
                        &format!("* {seq} FETCH (UID {} FLAGS ({}))", m.imap_uid, format_imap_flags(m, deleted_ids.contains(&m.id))),
                    );
                }
                let _ = write_line(reader.get_mut(), &format!("{tag} OK STORE completed"));
            }
            "SEARCH" => {
                let (Some(ref mb), Some(ref folder)) = (&authed, &selected_folder) else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Select a mailbox first"));
                    continue;
                };
                let msgs = db.list_folder_messages(&mb.id, folder);
                let q_upper = actual_args.to_ascii_uppercase();
                let mut hits = Vec::new();
                for (idx, m) in msgs.iter().enumerate() {
                    let seq = idx + 1;
                    let matched = if q_upper == "ALL" || q_upper.is_empty() {
                        true
                    } else if q_upper == "UNSEEN" {
                        !m.is_read
                    } else if q_upper == "SEEN" {
                        m.is_read
                    } else if let Some(term) = q_upper.strip_prefix("SUBJECT ") {
                        let t = unquote(term.trim()).to_lowercase();
                        m.subject.to_lowercase().contains(&t)
                    } else if let Some(term) = q_upper.strip_prefix("FROM ") {
                        let t = unquote(term.trim()).to_lowercase();
                        m.from_addr.to_lowercase().contains(&t)
                    } else {
                        true
                    };
                    if matched {
                        hits.push(if is_uid { m.imap_uid.to_string() } else { seq.to_string() });
                    }
                }
                let _ = write_line(reader.get_mut(), &format!("* SEARCH {}", hits.join(" ")));
                let _ = write_line(reader.get_mut(), &format!("{tag} OK SEARCH completed"));
            }
            "EXPUNGE" => {
                let (Some(ref mb), Some(ref folder)) = (&authed, &selected_folder) else {
                    let _ = write_line(reader.get_mut(), &format!("{tag} NO Select a mailbox first"));
                    continue;
                };
                let msgs = db.list_folder_messages(&mb.id, folder);
                for (idx, m) in msgs.iter().enumerate() {
                    if deleted_ids.contains(&m.id) {
                        if db.delete_message(&mb.id, &m.id, &m.blob_path, m.size_bytes) {
                            let _ = write_line(reader.get_mut(), &format!("* {} EXPUNGE", idx + 1));
                        }
                    }
                }
                deleted_ids.clear();
                let _ = write_line(reader.get_mut(), &format!("{tag} OK EXPUNGE completed"));
            }
            _ => {
                let _ = write_line(reader.get_mut(), &format!("{tag} BAD Unknown or unsupported command"));
            }
        }
    }
}

pub fn spawn_pop3_listener(
    name: &'static str,
    addr: String,
    implicit_tls: bool,
    db: EngineDb,
    tls: Option<Arc<ServerConfig>>,
    running: Arc<AtomicBool>,
    failed_listeners: Arc<Mutex<Vec<String>>>,
) {
    if implicit_tls && tls.is_none() {
        eprintln!(
            "{{\"level\":\"warn\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"msg\":\"TLS cert/key not configured; POP3S listener on {addr} not started\"}}"
        );
        return;
    }

    let listener = match TcpListener::bind(&addr) {
        Ok(l) => {
            println!(
                "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"msg\":\"POP3 listener bound\"}}"
            );
            l
        }
        Err(e) => {
            eprintln!(
                "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"listener\":\"{name}\",\"addr\":\"{addr}\",\"error\":\"{e}\"}}"
            );
            if let Ok(mut g) = failed_listeners.lock() {
                g.push(format!("{name} ({addr}): {e}"));
            }
            return;
        }
    };

    let limiter = Arc::new(LoginRateLimiter::new());
    thread::spawn(move || {
        for incoming in listener.incoming() {
            if !running.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = incoming else { continue; };
            let db_c = db.clone();
            let tls_c = tls.clone();
            let lim_c = limiter.clone();
            thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(120)));
                let peer_ip = stream.peer_addr().map(|a| a.ip().to_string()).unwrap_or_default();
                if security::is_ip_blocked(&peer_ip) {
                    return;
                }
                if implicit_tls {
                    if let Some(cfg) = tls_c {
                        if let Ok(conn) = ServerConnection::new(cfg) {
                            let mut tls_stream = StreamOwned::new(conn, stream);
                            handle_pop3_session(&mut tls_stream, &peer_ip, &db_c, &lim_c, true, false);
                        }
                    }
                } else {
                    let mut plain = stream;
                    let upgrade = handle_pop3_session(&mut plain, &peer_ip, &db_c, &lim_c, true, tls_c.is_some());
                    if upgrade {
                        if let Some(cfg) = tls_c {
                            if let Ok(conn) = ServerConnection::new(cfg) {
                                let mut tls_stream = StreamOwned::new(conn, plain);
                                handle_pop3_session(&mut tls_stream, &peer_ip, &db_c, &lim_c, false, false);
                            }
                        }
                    }
                }
            });
        }
    });
}

fn handle_pop3_session<S: Read + Write>(
    stream: &mut S,
    peer_ip: &str,
    db: &EngineDb,
    limiter: &LoginRateLimiter,
    send_greeting: bool,
    stls_available: bool,
) -> bool {
    if send_greeting {
        let _ = write_line(stream, "+OK PingMail POP3 server ready");
    }
    let mut reader = BufReader::new(stream);
    let mut pending_user: Option<String> = None;
    let mut authed: Option<AuthMailbox> = None;
    let mut snapshot: Vec<MessageRecord> = Vec::new();
    let mut marked_deleted: HashSet<usize> = HashSet::new();

    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => return false,
            Ok(_) => {}
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, ' ');
        let cmd = parts.next().unwrap_or("").to_ascii_uppercase();
        let arg = parts.next().unwrap_or("").trim();

        match cmd.as_str() {
            "CAPA" => {
                let _ = write_line(reader.get_mut(), "+OK Capability list follows");
                let _ = write_line(reader.get_mut(), "USER");
                let _ = write_line(reader.get_mut(), "UIDL");
                let _ = write_line(reader.get_mut(), "TOP");
                if stls_available {
                    let _ = write_line(reader.get_mut(), "STLS");
                }
                let _ = write_line(reader.get_mut(), ".");
            }
            "STLS" if stls_available => {
                let _ = write_line(reader.get_mut(), "+OK Begin TLS negotiation");
                return true;
            }
            "USER" => {
                if arg.is_empty() {
                    let _ = write_line(reader.get_mut(), "-ERR USER requires username");
                } else {
                    pending_user = Some(arg.to_string());
                    let _ = write_line(reader.get_mut(), "+OK USER accepted");
                }
            }
            "PASS" => {
                if limiter.is_blocked(peer_ip) {
                    let _ = write_line(reader.get_mut(), "-ERR Too many failed login attempts");
                    continue;
                }
                let Some(ref user) = pending_user else {
                    let _ = write_line(reader.get_mut(), "-ERR USER required first");
                    continue;
                };
                if let Some(mb) = db.verify_mailbox_credentials(user, arg) {
                    limiter.check_and_record(peer_ip, true);
                    snapshot = db.list_folder_messages(&mb.id, "INBOX");
                    authed = Some(mb);
                    let _ = write_line(reader.get_mut(), "+OK Mailbox locked and ready");
                } else {
                    limiter.check_and_record(peer_ip, false);
                    let _ = write_line(reader.get_mut(), "-ERR Authentication failed");
                }
            }
            "STAT" => {
                if authed.is_none() {
                    let _ = write_line(reader.get_mut(), "-ERR Authentication required");
                    continue;
                }
                let mut count = 0usize;
                let mut total_bytes = 0u64;
                for (i, m) in snapshot.iter().enumerate() {
                    if !marked_deleted.contains(&(i + 1)) {
                        count += 1;
                        total_bytes += m.size_bytes;
                    }
                }
                let _ = write_line(reader.get_mut(), &format!("+OK {count} {total_bytes}"));
            }
            "LIST" => {
                if authed.is_none() {
                    let _ = write_line(reader.get_mut(), "-ERR Authentication required");
                    continue;
                }
                if !arg.is_empty() {
                    if let Ok(n) = arg.parse::<usize>() {
                        if n >= 1 && n <= snapshot.len() && !marked_deleted.contains(&n) {
                            let _ = write_line(reader.get_mut(), &format!("+OK {n} {}", snapshot[n - 1].size_bytes));
                        } else {
                            let _ = write_line(reader.get_mut(), "-ERR No such message");
                        }
                    } else {
                        let _ = write_line(reader.get_mut(), "-ERR Invalid message number");
                    }
                } else {
                    let _ = write_line(reader.get_mut(), "+OK scan listing follows");
                    for (i, m) in snapshot.iter().enumerate() {
                        let n = i + 1;
                        if !marked_deleted.contains(&n) {
                            let _ = write_line(reader.get_mut(), &format!("{n} {}", m.size_bytes));
                        }
                    }
                    let _ = write_line(reader.get_mut(), ".");
                }
            }
            "UIDL" => {
                if authed.is_none() {
                    let _ = write_line(reader.get_mut(), "-ERR Authentication required");
                    continue;
                }
                let _ = write_line(reader.get_mut(), "+OK");
                for (i, m) in snapshot.iter().enumerate() {
                    let n = i + 1;
                    if !marked_deleted.contains(&n) {
                        let _ = write_line(reader.get_mut(), &format!("{n} {}", m.id));
                    }
                }
                let _ = write_line(reader.get_mut(), ".");
            }
            "RETR" => {
                if authed.is_none() {
                    let _ = write_line(reader.get_mut(), "-ERR Authentication required");
                    continue;
                }
                let Ok(n) = arg.parse::<usize>() else {
                    let _ = write_line(reader.get_mut(), "-ERR Invalid message number");
                    continue;
                };
                if n < 1 || n > snapshot.len() || marked_deleted.contains(&n) {
                    let _ = write_line(reader.get_mut(), "-ERR No such message");
                    continue;
                }
                let raw = fs::read(&snapshot[n - 1].blob_path).unwrap_or_default();
                let _ = write_line(reader.get_mut(), &format!("+OK {} octets", raw.len()));
                let text = String::from_utf8_lossy(&raw).replace("\r\n", "\n");
                for l in text.split('\n') {
                    let line_out = if l.starts_with('.') { format!(".{l}") } else { l.to_string() };
                    let _ = write_line(reader.get_mut(), &line_out);
                }
                let _ = write_line(reader.get_mut(), ".");
            }
            "DELE" => {
                if authed.is_none() {
                    let _ = write_line(reader.get_mut(), "-ERR Authentication required");
                    continue;
                }
                let Ok(n) = arg.parse::<usize>() else {
                    let _ = write_line(reader.get_mut(), "-ERR Invalid message number");
                    continue;
                };
                if n < 1 || n > snapshot.len() || marked_deleted.contains(&n) {
                    let _ = write_line(reader.get_mut(), "-ERR No such message");
                } else {
                    marked_deleted.insert(n);
                    let _ = write_line(reader.get_mut(), "+OK marked for deletion");
                }
            }
            "RSET" => {
                marked_deleted.clear();
                let _ = write_line(reader.get_mut(), "+OK");
            }
            "NOOP" => {
                let _ = write_line(reader.get_mut(), "+OK");
            }
            "QUIT" => {
                if let Some(ref mb) = authed {
                    for n in &marked_deleted {
                        if *n >= 1 && *n <= snapshot.len() {
                            let m = &snapshot[*n - 1];
                            let _ = db.delete_message(&mb.id, &m.id, &m.blob_path, m.size_bytes);
                        }
                    }
                }
                let _ = write_line(reader.get_mut(), "+OK PingMail POP3 server signing off");
                return false;
            }
            _ => {
                let _ = write_line(reader.get_mut(), "-ERR Unknown command");
            }
        }
    }
}

fn filter_seq_or_uid<'a>(
    msgs: &'a [MessageRecord],
    spec: &str,
    is_uid: bool,
) -> Vec<(usize, &'a MessageRecord)> {
    let s = spec.trim();
    if s == "1:*" || s == "*" {
        return msgs.iter().enumerate().map(|(i, m)| (i + 1, m)).collect();
    }
    if let Some((a_s, b_s)) = s.split_once(':') {
        let a = a_s.parse::<u32>().unwrap_or(1);
        let b = if b_s == "*" { u32::MAX } else { b_s.parse::<u32>().unwrap_or(u32::MAX) };
        return msgs
            .iter()
            .enumerate()
            .filter(|(i, m)| {
                let val = if is_uid { m.imap_uid } else { (i + 1) as u32 };
                val >= a && val <= b
            })
            .map(|(i, m)| (i + 1, m))
            .collect();
    }
    if let Ok(single) = s.parse::<u32>() {
        return msgs
            .iter()
            .enumerate()
            .filter(|(i, m)| {
                let val = if is_uid { m.imap_uid } else { (i + 1) as u32 };
                val == single
            })
            .map(|(i, m)| (i + 1, m))
            .collect();
    }
    msgs.iter().enumerate().map(|(i, m)| (i + 1, m)).collect()
}

fn format_imap_flags(m: &MessageRecord, is_deleted: bool) -> String {
    let mut flags = Vec::new();
    if m.is_read {
        flags.push("\\Seen");
    }
    if is_deleted {
        flags.push("\\Deleted");
    }
    flags.join(" ")
}

fn parse_imap_args(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    for ch in raw.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ' ' if !in_quotes => {
                if !cur.is_empty() {
                    out.push(cur.clone());
                    cur.clear();
                }
            }
            _ => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn unquote(s: &str) -> String {
    s.trim_matches('"').to_string()
}

fn write_line<W: Write>(w: &mut W, line: &str) -> std::io::Result<()> {
    w.write_all(line.as_bytes())?;
    w.write_all(b"\r\n")?;
    w.flush()
}
