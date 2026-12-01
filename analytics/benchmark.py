from __future__ import annotations

import json
import time

from analytics.app.main import PopulationRequest, population

records = [
    {"age_years": index % 90, "department": ("Cardiology", "Primary Care", "Neurology")[index % 3]}
    for index in range(10_000)
]
request = PopulationRequest.model_validate({"records": records})
started = time.perf_counter()
report = population(request)
elapsed_ms = (time.perf_counter() - started) * 1000

print(
    json.dumps(
        {
            "inputRecords": len(records),
            "elapsedMs": round(elapsed_ms, 2),
            "result": report,
        }
    )
)
