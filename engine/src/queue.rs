/// Exponential backoff schedule in seconds: 1m, 5m, 15m, 1h, 4h, 12h.
const BACKOFF_SECONDS: [u64; 6] = [60, 300, 900, 3600, 14400, 43200];

#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeliveryStatus {
    Pending,
    Delivering,
    Delivered,
    Failed,
    DeadLetter,
}

#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueJob {
    pub id: String,
    pub attempts: u32,
    pub max_attempts: u32,
    pub lease_epoch: u64,
    pub status: DeliveryStatus,
}

impl QueueJob {
    /// Claims a pending job by incrementing its monotonic `lease_epoch` fencing token.
    pub fn acquire_lease(&mut self) -> Result<u64, &'static str> {
        if self.status != DeliveryStatus::Pending {
            return Err("job is not pending");
        }
        self.lease_epoch += 1;
        self.status = DeliveryStatus::Delivering;
        Ok(self.lease_epoch)
    }

    /// Completes a job only if the caller still holds the active `lease_epoch`.
    pub fn mark_delivered(&mut self, epoch: u64) -> Result<(), &'static str> {
        if self.lease_epoch != epoch || self.status != DeliveryStatus::Delivering {
            return Err("stale lease_epoch");
        }
        self.status = DeliveryStatus::Delivered;
        Ok(())
    }

    /// Schedules a retry with exponential backoff or moves the job to DLQ when exhausted.
    pub fn record_failure(&mut self, epoch: u64) -> Result<Option<u64>, &'static str> {
        if self.lease_epoch != epoch || self.status != DeliveryStatus::Delivering {
            return Err("stale lease_epoch");
        }
        self.attempts += 1;
        if self.attempts >= self.max_attempts {
            self.status = DeliveryStatus::DeadLetter;
            return Ok(None);
        }
        self.status = DeliveryStatus::Pending;
        let idx = ((self.attempts - 1) as usize).min(BACKOFF_SECONDS.len() - 1);
        Ok(Some(BACKOFF_SECONDS[idx]))
    }
}

#[cfg(test)]
mod tests {
    use super::{DeliveryStatus, QueueJob};

    #[test]
    fn enforces_fencing_token_and_dlq_transition() {
        let mut job = QueueJob {
            id: "job-1".into(),
            attempts: 0,
            max_attempts: 2,
            lease_epoch: 0,
            status: DeliveryStatus::Pending,
        };

        let epoch1 = job.acquire_lease().expect("acquire epoch 1");
        assert_eq!(epoch1, 1);
        assert_eq!(job.record_failure(epoch1).unwrap(), Some(60));

        let epoch2 = job.acquire_lease().expect("acquire epoch 2");
        assert_eq!(epoch2, 2);
        // Stale worker holding epoch1 must be rejected.
        assert!(job.mark_delivered(epoch1).is_err());

        assert_eq!(job.record_failure(epoch2).unwrap(), None);
        assert_eq!(job.status, DeliveryStatus::DeadLetter);
    }
}
