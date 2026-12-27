-- Optional second factor for sign-ins with a password (BN-006). Rows exist only for accounts that
-- opted in, so accounts without it are unaffected.

CREATE TABLE two_factor_credentials (
    user_id INT UNSIGNED NOT NULL PRIMARY KEY,
    -- Versioned AES-256-GCM envelope. The key is derived from JWT_SECRET and never stored here.
    secret_encrypted VARBINARY(128) NOT NULL,
    -- Time step of the last accepted code. Every code works at most once.
    last_used_step BIGINT UNSIGNED NOT NULL,
    enabled_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_two_factor_credentials_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A new secret becomes active only after the user entered a code that was generated from it. Until
-- then an existing second factor keeps working.
CREATE TABLE two_factor_setups (
    user_id INT UNSIGNED NOT NULL PRIMARY KEY,
    session_version INT UNSIGNED NOT NULL,
    secret_encrypted VARBINARY(128) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_two_factor_setups_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_two_factor_setups_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Single-use codes for a lost device. Only hashes are stored; the codes are shown once.
CREATE TABLE two_factor_recovery_codes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    code_hash CHAR(64) NOT NULL,
    used_at DATETIME(6) NULL,
    CONSTRAINT uq_two_factor_recovery_codes UNIQUE (user_id, code_hash),
    CONSTRAINT fk_two_factor_recovery_codes_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The password was correct, the second factor is still missing. No session exists yet.
CREATE TABLE two_factor_challenges (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    -- Hash of the HttpOnly cookie of the browser that entered the password.
    token_hash CHAR(64) NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    session_version INT UNSIGNED NOT NULL,
    failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expires_at DATETIME(6) NOT NULL,
    CONSTRAINT uq_two_factor_challenges_token UNIQUE (token_hash),
    CONSTRAINT fk_two_factor_challenges_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_two_factor_challenges_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
