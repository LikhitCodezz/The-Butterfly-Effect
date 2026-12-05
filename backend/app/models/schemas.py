"""Pydantic request models."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class DiscoveryRequest(BaseModel):
    experiment: str = Field(min_length=1, max_length=40)
    budget: Literal["quick", "standard", "deep"] = "standard"
    runs: int | None = Field(default=None, ge=2, le=40)
    seed: int | None = Field(default=None, ge=0, le=2**31 - 1)


class ArchiveCreate(BaseModel):
    kind: Literal["snapshot", "discovery", "comparison", "favorite"] = "snapshot"
    experiment: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    config: dict = Field(default_factory=dict)
    seed: int | None = None
    generation: int = Field(default=0, ge=0)
    metrics: dict = Field(default_factory=dict)
    preview: dict | None = None
    session_id: str | None = None
    epsilon: float | None = None
    score: float | None = None


class ArchiveImport(BaseModel):
    format: str
    version: int
    items: list[dict]


class SnapshotRequest(BaseModel):
    title: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=2000)
    preview: dict | None = None
    kind: Literal["snapshot", "favorite"] = "snapshot"
