from dataclasses import dataclass


@dataclass(frozen=True)
class ActorContext:
    user_id: str
    organization_id: str
    email: str
    display_name: str
    role: str
