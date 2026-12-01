from __future__ import annotations

from datetime import datetime
from statistics import median
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

app = FastAPI(
    title="MediCore Operational Analytics",
    version="1.0.0",
    description=(
        "Deterministic operational analytics for synthetic data. "
        "This service does not provide diagnoses or treatment recommendations."
    ),
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Slot(StrictModel):
    provider_id: str = Field(min_length=1, max_length=80)
    available_minutes: int = Field(gt=0, le=1440)


class Appointment(StrictModel):
    provider_id: str = Field(min_length=1, max_length=80)
    duration_minutes: int = Field(gt=0, le=1440)
    status: Literal["scheduled", "completed", "cancelled", "no_show"]


class UtilizationRequest(StrictModel):
    slots: list[Slot] = Field(max_length=10000)
    appointments: list[Appointment] = Field(max_length=50000)


class WaitSample(StrictModel):
    scheduled_at: datetime
    seen_at: datetime

    @model_validator(mode="after")
    def seen_after_scheduled(self) -> WaitSample:
        if (
            self.scheduled_at.tzinfo is None
            or self.scheduled_at.utcoffset() is None
            or self.seen_at.tzinfo is None
            or self.seen_at.utcoffset() is None
        ):
            raise ValueError("timestamps must include a timezone")
        if self.seen_at < self.scheduled_at:
            raise ValueError("seen_at must not precede scheduled_at")
        return self


class WaitTimeRequest(StrictModel):
    samples: list[WaitSample] = Field(max_length=50000)


class LabTurnaroundSample(StrictModel):
    ordered_at: datetime
    resulted_at: datetime

    @model_validator(mode="after")
    def result_after_order(self) -> LabTurnaroundSample:
        if (
            self.ordered_at.tzinfo is None
            or self.ordered_at.utcoffset() is None
            or self.resulted_at.tzinfo is None
            or self.resulted_at.utcoffset() is None
        ):
            raise ValueError("timestamps must include a timezone")
        if self.resulted_at < self.ordered_at:
            raise ValueError("resulted_at must not precede ordered_at")
        return self


class LabTurnaroundRequest(StrictModel):
    samples: list[LabTurnaroundSample] = Field(max_length=50000)


class PopulationRecord(StrictModel):
    age_years: int = Field(ge=0, le=125)
    department: str = Field(min_length=1, max_length=100)


class PopulationRequest(StrictModel):
    records: list[PopulationRecord] = Field(max_length=50000)


def percentile(values: list[float], percentage: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, round((len(ordered) - 1) * percentage)))
    return round(ordered[index], 2)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/reports/utilization")
def utilization(request: UtilizationRequest) -> dict[str, object]:
    available: dict[str, int] = {}
    for slot in request.slots:
        available[slot.provider_id] = available.get(slot.provider_id, 0) + slot.available_minutes
    booked: dict[str, int] = {}
    for appointment in request.appointments:
        if appointment.status in {"scheduled", "completed"}:
            booked[appointment.provider_id] = (
                booked.get(appointment.provider_id, 0) + appointment.duration_minutes
            )
    if any(provider_id not in available for provider_id in booked):
        raise HTTPException(
            status_code=422,
            detail="Every appointment must reference a provider with available capacity.",
        )
    providers = []
    for provider_id, minutes in sorted(available.items()):
        used = booked.get(provider_id, 0)
        if used > minutes:
            raise HTTPException(
                status_code=422,
                detail="Booked minutes exceed available provider capacity.",
            )
        providers.append(
            {
                "providerId": provider_id,
                "availableMinutes": minutes,
                "bookedMinutes": used,
                "utilizationPercent": round(used / minutes * 100, 2),
            }
        )
    return {"data": {"providers": providers}}


@app.post("/v1/reports/wait-times")
def wait_times(request: WaitTimeRequest) -> dict[str, object]:
    wait_minutes = [
        (sample.seen_at - sample.scheduled_at).total_seconds() / 60
        for sample in request.samples
    ]
    return {
        "data": {
            "sampleCount": len(wait_minutes),
            "meanMinutes": (
                round(sum(wait_minutes) / len(wait_minutes), 2) if wait_minutes else None
            ),
            "medianMinutes": round(median(wait_minutes), 2) if wait_minutes else None,
            "p90Minutes": percentile(wait_minutes, 0.9),
        }
    }


@app.post("/v1/reports/lab-turnaround")
def lab_turnaround(request: LabTurnaroundRequest) -> dict[str, object]:
    hours = [
        (sample.resulted_at - sample.ordered_at).total_seconds() / 3600
        for sample in request.samples
    ]
    return {
        "data": {
            "sampleCount": len(hours),
            "meanHours": round(sum(hours) / len(hours), 2) if hours else None,
            "medianHours": round(median(hours), 2) if hours else None,
        }
    }


@app.post("/v1/reports/population")
def population(request: PopulationRequest) -> dict[str, object]:
    bands = {"0-17": 0, "18-39": 0, "40-64": 0, "65+": 0}
    departments: dict[str, int] = {}
    for record in request.records:
        band = (
            "0-17" if record.age_years < 18
            else "18-39" if record.age_years < 40
            else "40-64" if record.age_years < 65
            else "65+"
        )
        bands[band] += 1
        departments[record.department] = departments.get(record.department, 0) + 1
    return {
        "data": {
            "recordCount": len(request.records),
            "ageBands": bands,
            "departments": dict(sorted(departments.items())),
        }
    }
