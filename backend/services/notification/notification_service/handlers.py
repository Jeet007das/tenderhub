"""Event handlers for the `notification` consumer group, plus the deadline reminder job."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.dialects.postgresql import insert
from tenderhub_common.db import Database
from tenderhub_common.events import Event, Handler
from tenderhub_common.features import FeatureGate
from tenderhub_common.http import ServiceClient

from .config import Settings
from .inbox import add_notifications, as_uuids, preferences_for
from .mailer import Mailer
from .models import AuditLog

log = logging.getLogger("tenderhub.notification.handlers")


def _parse_dt(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _money(value: Any) -> str:
    try:
        amount = float(value)
    except TypeError, ValueError:
        return "—"
    if amount >= 1e7:
        return f"₹{amount / 1e7:,.2f} Cr"
    if amount >= 1e5:
        return f"₹{amount / 1e5:,.2f} L"
    return f"₹{amount:,.0f}"


class EventProcessor:
    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        mailer: Mailer,
        identity: ServiceClient,
        tender: ServiceClient,
        features: FeatureGate,
    ) -> None:
        self.settings = settings
        self.db = db
        self.mailer = mailer
        self.identity = identity
        self.tender = tender
        self.features = features

    def handlers(self) -> dict[str, Handler]:
        return {
            "user.registered": self.on_user_registered,
            "user.invited": self.on_user_invited,
            "user.password_reset_requested": self.on_password_reset,
            "user.verified": self.on_user_verified,
            "tender.published": self.on_tender_published,
            "tender.corrigendum_issued": self.on_corrigendum,
            "tender.closed": self.on_tender_closed,
            "tender.awarded": self.on_tender_awarded,
            "tender.cancelled": self.on_tender_cancelled,
            "bid.submitted": self.on_bid_submitted,
            "bid.withdrawn": self.on_bid_withdrawn,
            "bid.evaluated": self.on_bid_evaluated,
            "clarification.asked": self.on_clarification_asked,
            "clarification.answered": self.on_clarification_answered,
            "audit.recorded": self.on_audit,
        }

    # ----- helpers -------------------------------------------------------------------------------------------

    def url(self, path: str) -> str:
        return f"{self.settings.app_base_url.rstrip('/')}{path}"

    async def users(self, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, Any]]:
        if not user_ids:
            return {}
        rows = await self.identity.post("/internal/users/batch", json={"ids": [str(u) for u in user_ids]})
        result: dict[uuid.UUID, dict[str, Any]] = {}
        for row in rows or []:
            try:
                result[uuid.UUID(str(row["id"]))] = row
            except KeyError, ValueError:
                continue
        return result

    async def members(self, org_id: Any, permission: str) -> list[uuid.UUID]:
        if not org_id:
            return []
        rows = await self.identity.get(f"/internal/organizations/{org_id}/members", params={"permission": permission})
        return as_uuids(row.get("id") for row in rows or [])

    async def watchers(self, tender_id: Any) -> list[uuid.UUID]:
        return as_uuids(await self.tender.get(f"/internal/tenders/{tender_id}/watchers") or [])

    async def bidders(self, tender_id: Any) -> list[uuid.UUID]:
        data = await self.tender.get(f"/internal/tenders/{tender_id}/participants") or {}
        return as_uuids(data.get("bidder_user_ids") or [])

    async def alert(
        self,
        user_ids: list[uuid.UUID],
        *,
        type: str,
        title: str,
        body: str,
        link: str | None,
        preference: str | None,
        email_lines: list[str] | None = None,
        facts: list[tuple[str, str]] | None = None,
        cta_label: str = "Open in TenderHub",
        send_email: bool = True,
        email_template: str = "alert",
        email_context: dict[str, Any] | None = None,
    ) -> int:
        """In-app notification for every user; email for those whose preferences allow it."""
        user_ids = list(dict.fromkeys(user_ids))
        if not user_ids:
            return 0
        async with self.db.sessionmaker() as session:
            await add_notifications(session, user_ids, type=type, title=title, body=body, link=link)
            prefs = await preferences_for(session, user_ids)
        if not send_email or not await self.features.allows("email_notifications", None):
            return 0
        wanted = [
            uid
            for uid in user_ids
            if prefs[uid].email_enabled and (preference is None or getattr(prefs[uid], preference))
        ]
        users = await self.users(wanted)
        sent = 0
        for uid in wanted:
            user = users.get(uid)
            if not user or user.get("status") not in (None, "active") or not user.get("email"):
                continue
            await self.mailer.send(
                to=user["email"],
                template=email_template,
                subject=title,
                context={
                    "full_name": user.get("full_name"),
                    "lines": email_lines or [body],
                    "facts": facts or [],
                    "cta_label": cta_label,
                    "cta_url": self.url(link) if link else None,
                    **(email_context or {}),
                },
            )
            sent += 1
        return sent

    # ----- transactional emails (always sent; reserved domains are skipped by the mailer) --------------------

    async def on_user_registered(self, event: Event) -> None:
        p = event.payload
        await self.mailer.send(
            to=p["email"],
            template="verify_email",
            subject=f"Confirm your {self.settings.app_name} email",
            context={"full_name": p.get("full_name") or "there", "verify_url": p["verify_url"]},
        )

    async def on_user_invited(self, event: Event) -> None:
        p = event.payload
        await self.mailer.send(
            to=p["email"],
            template="invitation",
            subject=f"You're invited to {self.settings.app_name}",
            context={
                "full_name": p.get("full_name"),
                "invite_url": p["invite_url"],
                "invited_by_name": p.get("invited_by_name") or "An administrator",
                "role_names": list(p.get("role_names") or []),
                "organization_name": p.get("organization_name"),
            },
        )

    async def on_password_reset(self, event: Event) -> None:
        p = event.payload
        await self.mailer.send(
            to=p["email"],
            template="password_reset",
            subject=f"Reset your {self.settings.app_name} password",
            context={"full_name": p.get("full_name") or "there", "reset_url": p["reset_url"]},
        )

    async def on_user_verified(self, event: Event) -> None:
        user_ids = as_uuids([event.payload.get("user_id")])
        async with self.db.sessionmaker() as session:
            await add_notifications(
                session,
                user_ids,
                type="welcome",
                title=f"Welcome to {self.settings.app_name}",
                body="Your email is verified. Explore tenders or complete your organisation profile to get "
                "better recommendations.",
                link="/dashboard",
            )

    # ----- tender lifecycle -----------------------------------------------------------------------------------

    async def on_tender_published(self, event: Event) -> None:
        p = event.payload
        tender_id = p["tender_id"]
        matches = await self.tender.get("/internal/saved-searches/matches", params={"tender_id": tender_id}) or []
        by_user: dict[uuid.UUID, list[dict[str, Any]]] = {}
        for match in matches:
            for uid in as_uuids([match.get("user_id")]):
                by_user.setdefault(uid, []).append(match)
        link = f"/tenders/{tender_id}"
        facts = [
            ("Reference", str(p.get("reference_no") or "—")),
            ("Estimated value", _money(p.get("estimated_value"))),
            ("Bids close", str(p.get("bid_submission_end") or "—")),
        ]
        for uid, user_matches in by_user.items():
            names = ", ".join(f"“{m.get('name', 'Saved search')}”" for m in user_matches)
            instant = any(m.get("alert_frequency", "instant") == "instant" for m in user_matches)
            await self.alert(
                [uid],
                type="saved_search_match",
                title=f"New tender matches {names}"[:200],
                body=f"{p.get('reference_no', '')}: {p.get('title', '')}",
                link=link,
                preference="saved_search_alerts",
                facts=facts,
                cta_label="View tender",
                send_email=instant,
                email_lines=[f"A newly published tender matches your saved search {names}:", str(p.get("title", ""))],
            )

    async def on_corrigendum(self, event: Event) -> None:
        p = event.payload
        tender_id = p["tender_id"]
        users = (await self.watchers(tender_id)) + (await self.bidders(tender_id))
        await self.alert(
            users,
            type="corrigendum",
            title=f"Corrigendum {p.get('corrigendum_no', '')} issued".replace("  ", " "),
            body=f"{p.get('reference_no', '')}: {p.get('summary', '')}",
            link=f"/tenders/{tender_id}?tab=corrigenda",
            preference="bid_updates",
            cta_label="Review changes",
            email_lines=[f"A corrigendum was issued for “{p.get('title', '')}”.", str(p.get("summary", ""))],
        )

    async def on_tender_closed(self, event: Event) -> None:
        p = event.payload
        users = await self.members(p.get("buyer_org_id"), "bid.evaluate")
        await self.alert(
            users,
            type="tender_closed",
            title="Bidding closed: ready for evaluation",
            body=f"{p.get('reference_no', '')}: {p.get('title', '')}",
            link=f"/tenders/{p['tender_id']}?tab=bids",
            preference="bid_updates",
            cta_label="Start evaluation",
        )

    async def on_tender_awarded(self, event: Event) -> None:
        p = event.payload
        users = await self.bidders(p["tender_id"])
        await self.alert(
            users,
            type="tender_awarded",
            title="Award result published",
            body=f"{p.get('reference_no', '')}: {p.get('title', '')} has been awarded.",
            link=f"/tenders/{p['tender_id']}",
            preference="bid_updates",
            cta_label="See the result",
        )

    async def on_tender_cancelled(self, event: Event) -> None:
        p = event.payload
        tender_id = p["tender_id"]
        users = (await self.watchers(tender_id)) + (await self.bidders(tender_id))
        await self.alert(
            users,
            type="tender_cancelled",
            title="Tender cancelled",
            body=f"{p.get('reference_no', '')}: {p.get('reason') or 'cancelled by the buyer'}",
            link=f"/tenders/{tender_id}",
            preference="bid_updates",
        )

    # ----- bids --------------------------------------------------------------------------------------------------

    async def on_bid_submitted(self, event: Event) -> None:
        p = event.payload
        link = f"/tenders/{p['tender_id']}"
        # Sealed bidding: the buyer learns that a bid arrived, never who sent it, until opening.
        await self.alert(
            await self.members(p.get("buyer_org_id"), "bid.view_received"),
            type="bid_received",
            title="New bid received",
            body=f"A bid was submitted on {p.get('reference_no', '')}.",
            link=link,
            preference="bid_updates",
            send_email=False,
        )
        await self.alert(
            as_uuids([p.get("submitted_by")]),
            type="bid_submitted",
            title="Bid submitted successfully",
            body=f"Your bid on {p.get('reference_no', '')} ({p.get('title', '')}) was submitted.",
            link=f"/bids/{p['bid_id']}",
            preference="bid_updates",
            cta_label="View your bid",
            facts=[("Tender", str(p.get("title", ""))), ("Reference", str(p.get("reference_no", "")))],
        )

    async def on_bid_withdrawn(self, event: Event) -> None:
        p = event.payload
        await self.alert(
            await self.members(p.get("buyer_org_id"), "bid.view_received"),
            type="bid_withdrawn",
            title="A bid was withdrawn",
            body="A bidder withdrew their bid before the deadline.",
            link=f"/tenders/{p['tender_id']}",
            preference="bid_updates",
            send_email=False,
        )

    async def on_bid_evaluated(self, event: Event) -> None:
        p = event.payload
        qualified = bool(p.get("qualified"))
        await self.alert(
            await self.members(p.get("vendor_org_id"), "bid.view_own"),
            type="bid_evaluated",
            title="Technical evaluation result",
            body="Your bid was technically qualified." if qualified else "Your bid was not technically qualified.",
            link=f"/bids/{p['bid_id']}",
            preference="bid_updates",
            cta_label="View your bid",
        )

    # ----- clarifications ----------------------------------------------------------------------------------------

    async def on_clarification_asked(self, event: Event) -> None:
        p = event.payload
        await self.alert(
            await self.members(p.get("buyer_org_id"), "clarification.answer"),
            type="clarification_asked",
            title="New clarification question",
            body=f"A bidder asked a question on {p.get('reference_no', '')}.",
            link=f"/tenders/{p['tender_id']}?tab=clarifications",
            preference="bid_updates",
            cta_label="Answer",
        )

    async def on_clarification_answered(self, event: Event) -> None:
        p = event.payload
        link = f"/tenders/{p['tender_id']}?tab=clarifications"
        asker = as_uuids([p.get("asked_by_user_id")])
        await self.alert(
            asker,
            type="clarification_answered",
            title="Your clarification was answered",
            body=f"The buyer answered your question on {p.get('reference_no', '')}.",
            link=link,
            preference="bid_updates",
            cta_label="Read the answer",
        )
        if p.get("is_public"):
            others = [u for u in await self.watchers(p["tender_id"]) if u not in asker]
            await self.alert(
                others,
                type="clarification_published",
                title="New public clarification",
                body=f"A clarification was published on {p.get('reference_no', '')}.",
                link=link,
                preference="bid_updates",
                send_email=False,
            )

    # ----- audit ---------------------------------------------------------------------------------------------------

    async def on_audit(self, event: Event) -> None:
        p = event.payload
        actor = as_uuids([p.get("actor_id")]) if p.get("actor_id") else []
        actor_org = as_uuids([p.get("actor_org_id")]) if p.get("actor_org_id") else []
        values = {
            "event_id": event.id,
            "at": _parse_dt(event.occurred_at) or datetime.now(UTC),
            "actor_id": actor[0] if actor else None,
            "actor_email": (p.get("actor_email") or None),
            "actor_org_id": actor_org[0] if actor_org else None,
            "action": str(p.get("action") or "unknown")[:100],
            "entity_type": str(p.get("entity_type") or "unknown")[:50],
            "entity_id": (str(p["entity_id"])[:100] if p.get("entity_id") else None),
            "summary": str(p.get("summary") or "")[:2000],
            "before": p.get("before") if isinstance(p.get("before"), dict) else None,
            "after": p.get("after") if isinstance(p.get("after"), dict) else None,
            "ip": (str(p["ip"])[:64] if p.get("ip") else None),
            "user_agent": (str(p["user_agent"])[:200] if p.get("user_agent") else None),
            "via": "ui_agent" if p.get("via") == "ui_agent" else None,
            "agent_run_id": (str(p["agent_run_id"])[:64] if p.get("agent_run_id") else None),
        }
        async with self.db.sessionmaker() as session:
            await session.execute(insert(AuditLog).values(**values).on_conflict_do_nothing(index_elements=["event_id"]))
            await session.commit()

    # ----- deadline reminders -----------------------------------------------------------------------------------

    async def deadline_reminders(self, redis: Any) -> int:
        """Remind watchers and draft-bid owners 48 h and 24 h before the deadline, once per window."""
        reminders = await self.tender.get("/internal/reminders", params={"within_hours": 48}) or []
        now = datetime.now(UTC)
        sent = 0
        for item in reminders:
            end = _parse_dt(item.get("bid_submission_end"))
            users = as_uuids([item.get("user_id")])
            if end is None or not users or end <= now:
                continue
            hours_left = (end - now).total_seconds() / 3600
            window = "24h" if hours_left <= 24 else "48h"
            key = f"tenderhub:reminder:{users[0]}:{item.get('tender_id')}:{window}"
            if not await redis.set(key, "1", nx=True, ex=4 * 86400):
                continue
            link = f"/tenders/{item.get('tender_id')}"
            hours = max(1, round(hours_left))
            await self.alert(
                users,
                type="deadline_reminder",
                title=f"Bids close in {hours} hours",
                body=f"{item.get('reference_no', '')}: {item.get('title', '')}",
                link=link,
                preference="deadline_reminders",
                email_template="deadline_reminder",
                email_context={
                    "title": str(item.get("title", "")),
                    "reference_no": str(item.get("reference_no", "")),
                    "closes_at": end.strftime("%d %b %Y, %H:%M UTC"),
                    "hours_left": hours,
                },
            )
            sent += 1
        return sent
