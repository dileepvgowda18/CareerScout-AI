import string


PASSWORD_POLICY_MESSAGE = (
    "Password must be 8 to 128 characters, include an uppercase letter, "
    "a lowercase letter, a number, a punctuation or symbol character, "
    "and have no leading or trailing whitespace."
)


def validate_password(password: str) -> str:
    if not isinstance(password, str):
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if not 8 <= len(password) <= 128:
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if password != password.strip():
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if not any("A" <= character <= "Z" for character in password):
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if not any("a" <= character <= "z" for character in password):
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if not any("0" <= character <= "9" for character in password):
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    if not any(character in string.punctuation for character in password):
        raise ValueError(PASSWORD_POLICY_MESSAGE)
    return password
