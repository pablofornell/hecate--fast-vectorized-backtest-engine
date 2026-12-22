use crate::Error;
use serde::{Deserialize, Serialize};

/// A strategy is data. JSON in, results out, no compilation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Strategy {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long: Option<SideRules>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short: Option<SideRules>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SideRules {
    pub entry: Rule,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit: Option<Rule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop: Option<Level>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Level>,
}

/// Distance of a stop or a target from the open price of the entry candle.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Level {
    /// `value` percent of the entry open: 2.0 is 2 %.
    Percent { value: f64 },
    /// `mult` times the ATR of the signal candle.
    Atr { period: u32, mult: f64 },
}

/// There is no "not": with a missing indicator value it would become true.
/// Use the opposite comparison instead.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rule {
    All(Vec<Rule>),
    Any(Vec<Rule>),
    Is(Operand, Op, Operand),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Above,
    Below,
    CrossesAbove,
    CrossesBelow,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Operand {
    Price(PriceField),
    Value(f64),
    Indicator(Indicator),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PriceField {
    Open,
    High,
    Low,
    Close,
    Volume,
}

/// The formulas are in `docs/SPEC.md`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Indicator {
    Sma { period: u32 },
    Ema { period: u32 },
    Rsi { period: u32 },
    Atr { period: u32 },
    Roc { period: u32 },
    StochK { period: u32 },
    BollingerUpper { period: u32, mult: f64 },
    BollingerLower { period: u32, mult: f64 },
    MacdLine { fast: u32, slow: u32 },
    MacdSignal { fast: u32, slow: u32, signal: u32 },
    DonchianHigh { period: u32 },
    DonchianLow { period: u32 },
    VolumeSma { period: u32 },
}

pub(crate) const MAX_PERIOD: u32 = 10_000;
const MAX_DEPTH: usize = 16;

impl Strategy {
    pub fn validate(&self) -> Result<(), Error> {
        let check = || -> Result<(), String> {
            if self.long.is_none() && self.short.is_none() {
                return Err("it has no long rules and no short rules".into());
            }
            for (side, is_long) in [(&self.long, true), (&self.short, false)] {
                let Some(s) = side else { continue };
                s.entry.check(0)?;
                if let Some(r) = &s.exit {
                    r.check(0)?;
                }
                if s.exit.is_none() && s.stop.is_none() && s.target.is_none() {
                    return Err("a side needs an exit rule, a stop or a target".into());
                }
                // A price cannot fall 100 %: such a level can never be hit.
                if let Some(l) = &s.stop {
                    l.check(is_long)?;
                }
                if let Some(l) = &s.target {
                    l.check(!is_long)?;
                }
            }
            Ok(())
        };
        check().map_err(|reason| Error::Strategy {
            name: self.name.clone(),
            reason,
        })
    }

    /// `true` if a rule reads the volume. On data without volume, which is 0 on every candle, such
    /// a rule can be always true or never true.
    pub fn uses_volume(&self) -> bool {
        [&self.long, &self.short]
            .into_iter()
            .flatten()
            .any(|s| s.entry.uses_volume() || s.exit.as_ref().is_some_and(Rule::uses_volume))
    }
}

fn check_period(p: u32) -> Result<(), String> {
    if (1..=MAX_PERIOD).contains(&p) {
        Ok(())
    } else {
        Err(format!("the period {p} is not from 1 to {MAX_PERIOD}"))
    }
}

fn check_mult(m: f64) -> Result<(), String> {
    if m.is_finite() && m > 0.0 {
        Ok(())
    } else {
        Err(format!("the multiplier {m} is not more than 0"))
    }
}

impl Level {
    fn check(&self, below_entry: bool) -> Result<(), String> {
        match *self {
            Level::Percent { value } => {
                check_mult(value)?;
                if below_entry && value >= 100.0 {
                    return Err(format!("a level {value} % below the entry is not possible"));
                }
                Ok(())
            }
            Level::Atr { period, mult } => check_period(period).and(check_mult(mult)),
        }
    }
}

impl Rule {
    fn check(&self, depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err(format!("the rules have more than {MAX_DEPTH} levels"));
        }
        match self {
            Rule::All(rules) | Rule::Any(rules) => {
                if rules.is_empty() {
                    return Err("a group of rules is empty".into());
                }
                rules.iter().try_for_each(|r| r.check(depth + 1))
            }
            Rule::Is(a, _, b) => a.check().and(b.check()),
        }
    }

    fn uses_volume(&self) -> bool {
        match self {
            Rule::All(rules) | Rule::Any(rules) => rules.iter().any(Rule::uses_volume),
            Rule::Is(a, _, b) => a.is_volume() || b.is_volume(),
        }
    }
}

impl Operand {
    fn check(&self) -> Result<(), String> {
        match self {
            Operand::Price(_) => Ok(()),
            Operand::Value(v) if v.is_finite() => Ok(()),
            Operand::Value(v) => Err(format!("the value {v} is not a finite number")),
            Operand::Indicator(i) => i.check(),
        }
    }

    fn is_volume(&self) -> bool {
        matches!(
            self,
            Operand::Price(PriceField::Volume) | Operand::Indicator(Indicator::VolumeSma { .. })
        )
    }
}

impl Indicator {
    fn check(&self) -> Result<(), String> {
        use Indicator::*;
        match *self {
            Sma { period }
            | Ema { period }
            | Rsi { period }
            | Atr { period }
            | Roc { period }
            | StochK { period }
            | DonchianHigh { period }
            | DonchianLow { period }
            | VolumeSma { period } => check_period(period),
            BollingerUpper { period, mult } | BollingerLower { period, mult } => {
                check_period(period).and(check_mult(mult))
            }
            MacdLine { fast, slow } => check_macd(fast, slow),
            MacdSignal { fast, slow, signal } => check_macd(fast, slow).and(check_period(signal)),
        }
    }
}

fn check_macd(fast: u32, slow: u32) -> Result<(), String> {
    check_period(fast).and(check_period(slow))?;
    if fast < slow {
        Ok(())
    } else {
        Err(format!(
            "the fast period {fast} is not less than the slow period {slow}"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_rules_that_read_the_volume() {
        let is = |a, b| Rule::Is(a, Op::Below, b);
        let close = Operand::Price(PriceField::Close);
        let strategy = |entry: Rule, exit: Option<Rule>| Strategy {
            name: String::new(),
            long: None,
            short: Some(SideRules {
                entry,
                exit,
                stop: None,
                target: None,
            }),
        };
        let plain = is(close, Operand::Value(1.0));
        let volume = is(Operand::Price(PriceField::Volume), Operand::Value(1.0));
        let sma = is(
            close,
            Operand::Indicator(Indicator::VolumeSma { period: 5 }),
        );
        assert!(!strategy(plain.clone(), Some(plain.clone())).uses_volume());
        assert!(strategy(volume.clone(), None).uses_volume());
        assert!(strategy(plain.clone(), Some(volume)).uses_volume());
        assert!(strategy(Rule::All(vec![plain.clone(), Rule::Any(vec![sma])]), None).uses_volume());
    }
}
