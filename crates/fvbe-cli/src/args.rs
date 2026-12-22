//! Minimal `--name value` / `--name=value` / `--flag` parser. No clap on purpose.
use std::collections::{HashMap, HashSet};
use std::str::FromStr;

pub struct Parsed {
    values: HashMap<String, String>,
    flags: HashSet<String>,
}

/// `values` take an argument, `flags` do not. Names are given without the `--`.
pub fn parse(args: &[String], values: &[&str], flags: &[&str]) -> Result<Parsed, String> {
    let mut parsed = Parsed {
        values: HashMap::new(),
        flags: HashSet::new(),
    };
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let Some(body) = arg.strip_prefix("--") else {
            return Err(format!("unexpected argument \"{arg}\""));
        };
        let (name, inline) = match body.split_once('=') {
            Some((n, v)) => (n, Some(v.to_string())),
            None => (body, None),
        };
        if flags.contains(&name) {
            if inline.is_some() {
                return Err(format!("--{name} takes no value"));
            }
            parsed.flags.insert(name.to_string());
        } else if values.contains(&name) {
            let value = match inline {
                Some(v) => v,
                None => it
                    .next()
                    .ok_or_else(|| format!("--{name} needs a value"))?
                    .clone(),
            };
            if parsed.values.insert(name.to_string(), value).is_some() {
                return Err(format!("--{name} is given twice"));
            }
        } else {
            return Err(format!("unknown option --{name}"));
        }
    }
    Ok(parsed)
}

impl Parsed {
    pub fn flag(&self, name: &str) -> bool {
        self.flags.contains(name)
    }

    pub fn text(&self, name: &str) -> Option<&str> {
        self.values.get(name).map(String::as_str)
    }

    pub fn required(&self, name: &str) -> Result<&str, String> {
        self.text(name)
            .ok_or_else(|| format!("--{name} is required"))
    }

    pub fn number<T: FromStr>(&self, name: &str) -> Result<Option<T>, String> {
        self.text(name)
            .map(|s| {
                s.parse()
                    .map_err(|_| format!("--{name}: \"{s}\" is not a valid number"))
            })
            .transpose()
    }

    pub fn number_or<T: FromStr>(&self, name: &str, default: T) -> Result<T, String> {
        Ok(self.number(name)?.unwrap_or(default))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parses_values_flags_and_equals() {
        let p = parse(
            &args(&["--runs", "3", "--seed=9", "--json"]),
            &["runs", "seed", "out"],
            &["json"],
        )
        .unwrap();
        assert_eq!(p.number_or("runs", 5usize).unwrap(), 3);
        assert_eq!(p.number_or("seed", 1u64).unwrap(), 9);
        assert_eq!(p.number::<u64>("missing").unwrap(), None);
        assert!(p.flag("json"));
        assert!(p.text("out").is_none());
        assert_eq!(p.required("out").unwrap_err(), "--out is required");
    }

    #[test]
    fn rejects_bad_input() {
        let parse = |a: &[&str]| parse(&args(a), &["runs"], &["json"]).err().unwrap();
        assert!(parse(&["--nope"]).contains("unknown option --nope"));
        assert!(parse(&["--runs"]).contains("needs a value"));
        assert!(parse(&["runs"]).contains("unexpected argument"));
        assert!(parse(&["--json=1"]).contains("takes no value"));
        assert!(parse(&["--runs", "1", "--runs", "2"]).contains("twice"));
        let p = super::parse(&args(&["--runs", "x"]), &["runs"], &[]).unwrap();
        assert!(p.number::<u32>("runs").unwrap_err().contains("\"x\""));
    }
}
