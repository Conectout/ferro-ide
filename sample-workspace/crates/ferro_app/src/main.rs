use ferro_core::{LatencyMs, ThroughputRps, summarize};

/// Entrypoint for the sample telemetry report binary.
fn main() {
    let latency_samples = [8.4, 11.2, 9.7, 24.8, 13.1, 10.5, 16.9, 12.0];
    let throughput = ThroughputRps::new(2840.75);

    match summarize(&latency_samples) {
        Ok(stats) => {
            let mean = LatencyMs::new(stats.mean);
            let p95 = LatencyMs::new(stats.p95);
            println!("=== Ferro Telemetry Report ===");
            println!("Samples    : {}", stats.count);
            println!("Mean       : {mean}");
            println!("P95        : {p95}");
            println!("Throughput : {throughput}");
        }
        Err(err) => {
            eprintln!("Failed to compute telemetry report: {err}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use ferro_core::summarize;

    #[test]
    fn rejects_nan_samples() {
        let err = summarize(&[1.0, f64::NAN, 3.0]).unwrap_err();
        assert_eq!(
            err.to_string(),
            "sample at index 1 is NaN or infinite"
        );
    }
}
