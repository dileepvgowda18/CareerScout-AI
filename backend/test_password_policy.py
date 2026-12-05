import unittest

from password_policy import PASSWORD_POLICY_MESSAGE, validate_password


class PasswordPolicyTests(unittest.TestCase):
    def test_accepts_passwords_at_both_length_boundaries(self):
        self.assertEqual(validate_password("Aa1!bcde"), "Aa1!bcde")
        self.assertEqual(validate_password(f"Aa1!{'b' * 124}"), f"Aa1!{'b' * 124}")

    def test_rejects_passwords_outside_length_boundaries(self):
        for password in ("Aa1!bcd", f"Aa1!{'b' * 125}"):
            with self.subTest(length=len(password)):
                with self.assertRaisesRegex(ValueError, PASSWORD_POLICY_MESSAGE):
                    validate_password(password)

    def test_requires_each_ascii_character_class(self):
        invalid_passwords = (
            "aa1!bcde",
            "AA1!BCDE",
            "Aa!!bcde",
            "Aa12bcde",
        )
        for password in invalid_passwords:
            with self.subTest(password=password):
                with self.assertRaisesRegex(ValueError, PASSWORD_POLICY_MESSAGE):
                    validate_password(password)

    def test_requires_ascii_letters_and_digits_and_punctuation(self):
        for password in ("Äa1!bcde", "Aa١!bcde", "Aa1💥bcde"):
            with self.subTest(password=password):
                with self.assertRaisesRegex(ValueError, PASSWORD_POLICY_MESSAGE):
                    validate_password(password)

    def test_space_does_not_count_as_punctuation(self):
        with self.assertRaisesRegex(ValueError, PASSWORD_POLICY_MESSAGE):
            validate_password("Aa1 bcde")

    def test_rejects_leading_and_trailing_whitespace(self):
        for password in (
            " Aa1!bcde",
            "Aa1!bcde ",
            "\tAa1!bcde",
            "Aa1!bcde\n",
            "\u0085Aa1!bcde",
        ):
            with self.subTest(password=repr(password)):
                with self.assertRaisesRegex(ValueError, PASSWORD_POLICY_MESSAGE):
                    validate_password(password)

    def test_internal_space_is_allowed_when_other_punctuation_is_present(self):
        password = "Aa1! bcde"
        self.assertEqual(validate_password(password), password)


if __name__ == "__main__":
    unittest.main()
