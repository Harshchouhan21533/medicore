from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_utilization_counts_only_booked_statuses() -> None:
    response = client.post(
        "/v1/reports/utilization",
        json={
            "slots": [{"provider_id": "provider-1", "available_minutes": 120}],
            "appointments": [
                {"provider_id": "provider-1", "duration_minutes": 30, "status": "completed"},
                {"provider_id": "provider-1", "duration_minutes": 60, "status": "cancelled"},
            ],
        },
    )
    assert response.status_code == 200
    assert response.json()["data"]["providers"][0]["utilizationPercent"] == 25


def test_utilization_rejects_impossible_capacity() -> None:
    response = client.post(
        "/v1/reports/utilization",
        json={
            "slots": [{"provider_id": "provider-1", "available_minutes": 30}],
            "appointments": [
                {
                    "provider_id": "provider-1",
                    "duration_minutes": 45,
                    "status": "scheduled",
                }
            ],
        },
    )
    assert response.status_code == 422


def test_wait_time_rejects_negative_duration() -> None:
    response = client.post(
        "/v1/reports/wait-times",
        json={
            "samples": [
                {"scheduled_at": "2026-01-02T10:00:00Z", "seen_at": "2026-01-02T09:00:00Z"}
            ]
        },
    )
    assert response.status_code == 422


def test_wait_time_requires_timezone_aware_inputs() -> None:
    response = client.post(
        "/v1/reports/wait-times",
        json={
            "samples": [
                {"scheduled_at": "2026-01-02T10:00:00", "seen_at": "2026-01-02T10:10:00"}
            ]
        },
    )
    assert response.status_code == 422


def test_empty_population_is_a_valid_empty_report() -> None:
    response = client.post("/v1/reports/population", json={"records": []})
    assert response.status_code == 200
    assert response.json()["data"]["recordCount"] == 0


def test_health_endpoint() -> None:
    assert client.get("/health").json() == {"status": "ok"}
