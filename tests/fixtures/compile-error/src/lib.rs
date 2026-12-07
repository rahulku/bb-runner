// Deliberate compiler rejection, which must never be counted as a found bug.
pub fn invalid_return() -> u8 {
    "owned compiler error"
}
