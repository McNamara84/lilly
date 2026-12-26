-- Passkeys (NFR-SEC-005, BN-010, BN-011). LILLY never receives a private key, device PIN or
-- biometric data; these tables hold public verification material and lifecycle metadata only.

-- Opaque random WebAuthn user handle, shared by all passkeys of one account. Assigned when the
-- account gets its first passkey; it never appears in the ordinary API.
ALTER TABLE users
    ADD COLUMN webauthn_user_handle BINARY(16) NULL,
    ADD CONSTRAINT uq_users_webauthn_user_handle UNIQUE (webauthn_user_handle);

-- Accounts may now be created with a passkey. Existing values stay valid.
ALTER TABLE privacy_consents DROP CONSTRAINT chk_privacy_consents_method;
ALTER TABLE privacy_consents ADD CONSTRAINT chk_privacy_consents_method CHECK (
    registration_method IN ('password', 'google', 'github', 'passkey', 'legacy')
);

CREATE TABLE passkey_credentials (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    -- WebAuthn limits credential IDs to 1023 bytes. Unique across all accounts.
    credential_id VARBINARY(1023) NOT NULL,
    -- Versioned envelope around the verified credential: public key, signature counter, transports
    -- and backup flags. Attestation data is removed before it is stored.
    credential_json TEXT NOT NULL,
    name VARCHAR(100) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    -- Set only after a signature of this passkey was verified for a sign-in or confirmation.
    last_used_at DATETIME(6) NULL,
    CONSTRAINT uq_passkey_credentials_credential UNIQUE (credential_id),
    CONSTRAINT chk_passkey_credentials_json CHECK (JSON_VALID(credential_json)),
    CONSTRAINT fk_passkey_credentials_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_passkey_credentials_user (user_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Restricted access for accounts without a password that lost every passkey.
CREATE TABLE passkey_recovery_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    used_at DATETIME(6) NULL,
    CONSTRAINT uq_passkey_recovery_tokens_hash UNIQUE (token_hash),
    CONSTRAINT fk_passkey_recovery_tokens_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_passkey_recovery_tokens_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per started ceremony. The state contains the challenge and is erased on consumption.
CREATE TABLE passkey_ceremonies (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    token_hash CHAR(64) NOT NULL,
    -- Hash of the HttpOnly cookie of the browser that started the ceremony.
    binding_hash CHAR(64) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    -- NULL for anonymous registrations and sign-ins.
    user_id INT UNSIGNED NULL,
    session_version INT UNSIGNED NULL,
    recovery_token_id BIGINT UNSIGNED NULL,
    state_json TEXT NULL,
    created_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    consumed_at DATETIME(6) NULL,
    -- Hash of the credential of a completed registration, so a repeated request stays harmless.
    completed_credential_hash CHAR(64) NULL,
    CONSTRAINT uq_passkey_ceremonies_token UNIQUE (token_hash),
    CONSTRAINT chk_passkey_ceremonies_kind CHECK (
        kind IN ('register', 'login', 'add', 'reauth', 'recovery')
    ),
    CONSTRAINT chk_passkey_ceremonies_account CHECK (
        (kind IN ('register', 'login') AND user_id IS NULL)
        OR (kind IN ('add', 'reauth', 'recovery') AND user_id IS NOT NULL)
    ),
    CONSTRAINT fk_passkey_ceremonies_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_passkey_ceremonies_recovery FOREIGN KEY (recovery_token_id)
        REFERENCES passkey_recovery_tokens(id) ON DELETE CASCADE,
    INDEX idx_passkey_ceremonies_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Security audit trail without credential material, challenges, addresses or names.
CREATE TABLE security_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    action VARCHAR(40) NOT NULL,
    -- Keyed hash of the client address; it links events without storing the address.
    client_fingerprint CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_security_events_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_security_events_user (user_id, id),
    INDEX idx_security_events_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
