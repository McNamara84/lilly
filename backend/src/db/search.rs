/// Escapes a search term for `LIKE`, so that `%`, `_`, and `\` stand for themselves.
///
/// Escape each term once, right before binding it between the wildcards of the query.
pub fn escape_like(term: &str) -> String {
    let mut escaped = String::with_capacity(term.len());
    for character in term.chars() {
        if matches!(character, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(character);
    }
    escaped
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_every_like_metacharacter_once() {
        assert_eq!(escape_like("100%"), r"100\%");
        assert_eq!(escape_like("a_b"), r"a\_b");
        assert_eq!(escape_like(r"Pfad\zum"), r"Pfad\\zum");
        assert_eq!(escape_like("Müller & Söhne"), "Müller & Söhne");
    }
}
