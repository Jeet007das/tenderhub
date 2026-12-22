"""Admin CLI. Usage (from backend/):

uv run python -m identity_service.cli create-superadmin --email you@example.com [--name "Your Name"]
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import sys

from sqlalchemy import insert, select
from tenderhub_common.db import Database
from tenderhub_common.demo import PLATFORM_ORG

from . import crypto
from .config import get_settings
from .logic import now
from .models import Role, User, user_roles
from .seed import seed_catalog


async def create_superadmin(email: str, name: str, password: str) -> str:
    settings = get_settings()
    db = Database(settings.database_url)
    try:
        async with db.sessionmaker() as session:
            await seed_catalog(session)
            role = (await session.execute(select(Role).where(Role.key == "super_admin"))).scalar_one()
            user = (await session.execute(select(User).where(User.email == email))).scalar_one_or_none()
            if user is None:
                user = User(email=email, full_name=name, organization_id=PLATFORM_ORG.id, status="active")
                session.add(user)
                await session.flush()
            user.password_hash = crypto.hash_password(password)
            user.status = "active"
            user.email_verified_at = user.email_verified_at or now()
            user.full_name = name or user.full_name
            if "super_admin" not in user.role_keys:
                await session.execute(insert(user_roles).values(user_id=user.id, role_id=role.id))
            await session.commit()
            return str(user.id)
    finally:
        await db.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="identity_service.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create-superadmin", help="Create or reset a super administrator")
    create.add_argument("--email", required=True)
    create.add_argument("--name", default="")
    args = parser.parse_args(argv)
    email = args.email.strip().lower()
    password = getpass.getpass("Password: ")
    if password != getpass.getpass("Repeat password: "):
        print("Passwords don't match.", file=sys.stderr)
        return 1
    problems = crypto.password_problems(password, email)
    if problems:
        print("Password must have " + ", ".join(problems) + ".", file=sys.stderr)
        return 1
    user_id = asyncio.run(create_superadmin(email, args.name, password))
    print(f"Super administrator ready: {email} ({user_id})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
