pub fn identity(value: u8) -> u8 {
    value
}

#[cfg(test)]
mod tests {
    #[test]
    fn unchanged_identity() {
        assert_eq!(super::identity(7), 7);
    }
}
