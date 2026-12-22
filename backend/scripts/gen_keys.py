"""Create the RS256 key pair identity signs access tokens with. Run once: uv run python scripts/gen_keys.py"""

from __future__ import annotations

import os
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

KEYS = Path(__file__).resolve().parents[1] / ".keys"


def main() -> None:
    KEYS.mkdir(mode=0o700, exist_ok=True)
    private_path, public_path = KEYS / "jwt_private.pem", KEYS / "jwt_public.pem"
    if private_path.exists():
        print(f"keys already exist in {KEYS}")
        return
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    private_path.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    os.chmod(private_path, 0o600)
    public_path.write_bytes(
        key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    )
    print(f"wrote {private_path.name} and {public_path.name} to {KEYS}")


if __name__ == "__main__":
    main()
