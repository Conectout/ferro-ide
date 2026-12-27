//! Core telemetry & metrics primitives for the FerroIDE sample workspace.
//!
//! Explore this file to test:
//! - `rust-analyzer` inlay type hints & go-to-definition
//! - Macro expansion on `define_metric!`
//! - Unit test execution inside the FerroIDE Test Explorer

use std::fmt;

/// Macro that generates strongly-typed metric structs with unit labels and formatting.
#[macro_export]
macro_rules! define_metric {
    ($name:ident, $unit:expr, $doc:expr) => {
        #[doc = $doc]
        #[derive(Debug, Clone, Copy, PartialEq, PartialOrd)]
        pub struct $name(pub f64);

        impl $name {
            /// Creates a new metric value.
            pub const fn new(value: f64) -> Self {
                Self(value)
            }

            /// Returns the numeric value.
            pub const fn value(&self) -> f64 {
                self.0
            }

            /// Returns the display unit string.
            pub const fn unit() -> &'static str {
                $unit
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{:.2} {}", self.0, Self::unit())
            }
        }
    };
}

define_metric!(LatencyMs, "ms", "Request processing latency in milliseconds.");
define_metric!(ThroughputRps, "req/s", "Sustained throughput in requests per second.");

/// Summary statistics computed over a slice of numeric samples.
#[derive(Debug, Clone, PartialEq)]
pub struct SummaryStats {
    pub count: usize,
    pub min: f64,
    pub max: f64,
    pub mean: f64,
    pub p95: f64,
}

/// Errors produced when computing metrics on invalid inputs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MetricError {
    EmptyDataset,
    NonFiniteSample { index: usize },
}

impl fmt::Display for MetricError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyDataset => write!(f, "cannot compute summary statistics on an empty dataset"),
            Self::NonFiniteSample { index } => write!(f, "sample at index {index} is NaN or infinite"),
        }
    }
}

impl std::error::Error for MetricError {}

/// Computes summary statistics (min, max, mean, p95) for a sample slice.
pub fn summarize(samples: &[f64]) -> Result<SummaryStats, MetricError> {
    if samples.is_empty() {
        return Err(MetricError::EmptyDataset);
    }

    for (index, &value) in samples.iter().enumerate() {
        if !value.is_finite() {
            return Err(MetricError::NonFiniteSample { index });
        }
    }

    let mut sorted = samples.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));

    let count = sorted.len();
    let sum: f64 = sorted.iter().copied().sum();
    let p95_idx = ((count - 1) as f64 * 0.95).round() as usize;

    Ok(SummaryStats {
        count,
        min: sorted[0],
        max: sorted[count - 1],
        mean: sum / (count as f64),
        p95: sorted[p95_idx],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_valid_summary() {
        let samples = [12.0, 15.5, 9.5, 42.0, 18.0];
        let stats = summarize(&samples).expect("valid samples should summarize");
        assert_eq!(stats.count, 5);
        assert_eq!(stats.min, 9.5);
        assert_eq!(stats.max, 42.0);
        assert!((stats.mean - 19.4).abs() < 1e-9);
    }

    #[test]
    fn rejects_empty_input() {
        let err = summarize(&[]).unwrap_err();
        assert_eq!(err, MetricError::EmptyDataset);
    }

    #[test]
    fn formats_macro_generated_metrics() {
        let latency = LatencyMs::new(14.256);
        let throughput = ThroughputRps::new(1240.5);
        assert_eq!(latency.to_string(), "14.26 ms");
        assert_eq!(throughput.to_string(), "1240.50 req/s");
    }
}
