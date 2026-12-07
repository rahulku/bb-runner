// Deliberately unsafe arithmetic in owned test code, not an upstream finding.
pub fn divide(numerator: u8, denominator: u8) -> u8 {
    numerator / denominator
}
