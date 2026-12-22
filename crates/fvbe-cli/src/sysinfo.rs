//! Machine facts for the benchmark report. Linux `/proc`; "unknown" elsewhere.

pub fn cpu_model() -> String {
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|t| parse_cpu_model(&t))
        .unwrap_or_else(|| "unknown".into())
}

/// Peak resident set size in KiB (VmHWM).
pub fn peak_rss_kib() -> Option<u64> {
    parse_peak_rss_kib(&std::fs::read_to_string("/proc/self/status").ok()?)
}

fn field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines().find_map(|line| {
        let (k, v) = line.split_once(':')?;
        (k.trim() == key).then(|| v.trim())
    })
}

pub fn parse_cpu_model(cpuinfo: &str) -> Option<String> {
    // x86 says "model name"; many ARM boards say "Model" or "Hardware".
    ["model name", "Model", "Hardware"]
        .iter()
        .find_map(|k| field(cpuinfo, k))
        .filter(|v| !v.is_empty())
        .map(String::from)
}

pub fn parse_peak_rss_kib(status: &str) -> Option<u64> {
    field(status, "VmHWM")?
        .strip_suffix("kB")?
        .trim()
        .parse()
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_cpu_model() {
        let text = "processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Xeon(R) CPU @ 2.20GHz\nflags\t: fpu\n\nprocessor\t: 1\nmodel name\t: other\n";
        assert_eq!(
            parse_cpu_model(text).unwrap(),
            "Intel(R) Xeon(R) CPU @ 2.20GHz"
        );
        assert_eq!(
            parse_cpu_model("Model\t\t: Raspberry Pi 4\n").unwrap(),
            "Raspberry Pi 4"
        );
        assert_eq!(parse_cpu_model("processor : 0\n"), None);
        assert_eq!(parse_cpu_model(""), None);
    }

    #[test]
    fn reads_the_peak_rss() {
        let text = "Name:\tfvbe\nVmPeak:\t  999 kB\nVmHWM:\t  123456 kB\nVmRSS:\t   100 kB\n";
        assert_eq!(parse_peak_rss_kib(text), Some(123_456));
        assert_eq!(parse_peak_rss_kib("Name:\tfvbe\n"), None);
        assert_eq!(parse_peak_rss_kib("VmHWM:\tabc kB\n"), None);
    }

    #[test]
    fn the_real_files_work_on_linux() {
        if cfg!(target_os = "linux") {
            assert!(peak_rss_kib().unwrap() > 0);
            assert!(!cpu_model().is_empty());
        }
    }
}
