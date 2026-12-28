"""RAG-grounded follow-up question generator and Q&A answer recorder per call."""

from __future__ import annotations

import threading
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

from ml_backend.rag.policy_retriever import PolicyRetriever, RetrievedPolicy


@dataclass
class GeneratedQuestionRecord:
    id: str
    call_id: str
    question: str
    priority: int  # 1..10
    category: str  # verification|claim_details|incident|coverage|documents|follow_up|empathy|resolution
    reason: str
    policy_source: Optional[str] = None
    is_answered: bool = False
    answer_note: str = ""
    agent_response: str = ""
    answered_at: Optional[str] = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


QUESTION_TEMPLATES: Dict[str, List[Dict[str, object]]] = {
    "verification": [
        {"question": "Could you confirm your full name and policy number so I can pull up your coverage?", "priority": 9, "category": "verification", "reason": "Policy verification required before filing"},
        {"question": "Can you verify the registered address or phone number on file?", "priority": 7, "category": "verification", "reason": "DPDP identity check before sharing policy details"},
    ],
    "auto": [
        {"question": "Are you and everyone else involved currently in a safe location, and were there any injuries?", "priority": 10, "category": "incident", "reason": "Safety & medical priority per auto policy handbook"},
        {"question": "When and where exactly did the incident happen (date, time, landmark/highway)?", "priority": 9, "category": "incident", "reason": "Incident timestamp & location required for intake"},
        {"question": "Was a police report or FIR filed? If yes, could you share the report number?", "priority": 8, "category": "documents", "reason": "Mandatory for theft, hit-and-run, or third-party injury"},
        {"question": "Do you have the other driver's name, phone, and insurance details?", "priority": 8, "category": "claim_details", "reason": "Required for third-party liability assessment"},
        {"question": "Is the vehicle drivable or has it been towed to a workshop?", "priority": 7, "category": "incident", "reason": "Determines roadside assistance & inspection dispatch"},
    ],
    "home": [
        {"question": "Is everyone safe, and is your home currently habitable or do you need emergency housing?", "priority": 10, "category": "incident", "reason": "Temporary housing coverage check"},
        {"question": "What caused the damage and roughly when did it start?", "priority": 9, "category": "incident", "reason": "Determines peril coverage vs exclusion window"},
        {"question": "Have you taken any temporary steps to prevent further damage (e.g., shut off water/gas)?", "priority": 8, "category": "incident", "reason": "Mitigation step check per property policy"},
        {"question": "Do you have photos or contractor repair estimates ready to share?", "priority": 7, "category": "documents", "reason": "Accelerates surveyor assessment"},
    ],
    "health": [
        {"question": "Is this an emergency hospitalization or a planned medical procedure?", "priority": 10, "category": "incident", "reason": "Emergency vs prior-auth workflow distinction"},
        {"question": "What is the admission/treatment date, hospital name, and treating physician?", "priority": 9, "category": "claim_details", "reason": "Core clinical claim validation fields"},
        {"question": "Do you have a prior authorization code, itemized bills, or discharge summary?", "priority": 8, "category": "documents", "reason": "Required for cashless/reimbursement processing"},
        {"question": "Who is the patient and what is their relationship to the primary policyholder?", "priority": 8, "category": "verification", "reason": "Dependent eligibility verification"},
    ],
    "life": [
        {"question": "I am deeply sorry for your loss. When you are ready, could you share the date of passing?", "priority": 10, "category": "empathy", "reason": "Compassionate intake & primary claim field"},
        {"question": "Are you the named beneficiary or legal representative on the policy?", "priority": 9, "category": "verification", "reason": "Beneficiary entitlement verification"},
        {"question": "Do you already have a copy of the death certificate, or should I guide you on timelines?", "priority": 8, "category": "documents", "reason": "Primary required life claim document"},
    ],
    "commercial": [
        {"question": "What is the nature of the disruption and estimated operational downtime?", "priority": 9, "category": "claim_details", "reason": "Business interruption scope calculation"},
        {"question": "Were any employees or third parties injured or affected?", "priority": 9, "category": "incident", "reason": "Triggers liability triage if applicable"},
        {"question": "Do you have financial statements, invoices, or inventory records documenting the loss?", "priority": 8, "category": "documents", "reason": "Required to substantiate commercial loss"},
    ],
    "liability": [
        {"question": "Could you describe the third-party injury or property damage and incident date?", "priority": 9, "category": "incident", "reason": "Liability intake scope"},
        {"question": "Have you received any formal legal notice or demand letter?", "priority": 9, "category": "documents", "reason": "Determines immediate legal adjuster escalation"},
        {"question": "Do you have witness contact information from the scene?", "priority": 7, "category": "claim_details", "reason": "Supports independent adjuster review"},
    ],
    "empathy_high_stress": [
        {"question": "I can hear how stressful this has been. Let's take this one step at a time — what matters most to resolve first?", "priority": 10, "category": "empathy", "reason": "De-escalation triggered by high caller stress signal (human review)"},
        {"question": "Would you like me to bring a senior claims specialist onto the line or arrange a callback at a better time?", "priority": 9, "category": "resolution", "reason": "Offers supportive human escalation path"},
    ],
    "general": [
        {"question": "Could you briefly describe what happened and when it occurred?", "priority": 8, "category": "incident", "reason": "Initial intake context"},
        {"question": "What is your preferred phone or email for claim status updates?", "priority": 5, "category": "follow_up", "reason": "Communication preference recording"},
    ],
}


class RAGQuestionGenerator:
    """Generates policy-grounded questions and tracks agent-recorded answers per call."""

    def __init__(self, retriever: PolicyRetriever) -> None:
        self.retriever = retriever
        self._lock = threading.Lock()
        self._call_questions: Dict[str, List[GeneratedQuestionRecord]] = {}

    def generate(
        self,
        call_id: str,
        claim_type: str,
        transcript_summary: str,
        stress_level: str = "low",
        urgency_indicators: Optional[List[str]] = None,
        missing_fields: Optional[List[str]] = None,
        max_questions: int = 8,
    ) -> Tuple[List[GeneratedQuestionRecord], List[RetrievedPolicy]]:
        urgency_indicators = urgency_indicators or []
        missing_fields = missing_fields or []
        query = f"{claim_type} claim intake required details {transcript_summary} {' '.join(urgency_indicators)}".strip()
        policies: List[RetrievedPolicy] = self.retriever.retrieve(query, claim_type=claim_type, top_k=3)
        top_source = f"{policies[0].source} — {policies[0].section}" if policies else None

        candidates: List[Dict[str, object]] = []
        if any(k in urgency_indicators for k in ("hospital", "injured", "injury", "emergency", "bleeding", "ambulance")):
            candidates.append(
                {
                    "question": "Is anyone in immediate danger or in need of urgent medical attention right now?",
                    "priority": 10,
                    "category": "incident",
                    "reason": "Safety check triggered by emergency keywords",
                    "policy_source": top_source,
                }
            )
        if stress_level in ("high", "critical"):
            for item in QUESTION_TEMPLATES["empathy_high_stress"]:
                candidates.append({**item, "policy_source": None})

        if "POLICY" in missing_fields or "policy_number" in missing_fields:
            candidates.append({**QUESTION_TEMPLATES["verification"][0], "policy_source": top_source})

        bank = QUESTION_TEMPLATES.get(claim_type.lower(), QUESTION_TEMPLATES["general"])
        for item in bank:
            candidates.append({**item, "policy_source": top_source})

        if "DATE" in missing_fields and not any("when" in str(c["question"]).lower() or "date" in str(c["question"]).lower() for c in candidates):
            candidates.append(
                {
                    "question": "Could you confirm the exact date when the incident occurred?",
                    "priority": 9,
                    "category": "incident",
                    "reason": "Missing incident date entity",
                    "policy_source": top_source,
                }
            )

        candidates.append({**QUESTION_TEMPLATES["general"][-1], "policy_source": None})

        # Deduplicate against already stored questions for this call.
        with self._lock:
            existing = self._call_questions.setdefault(call_id, [])
            seen = {q.question.lower() for q in existing}
            new_records: List[GeneratedQuestionRecord] = []
            for c in sorted(candidates, key=lambda x: -int(x["priority"])):  # type: ignore[arg-type]
                qtext = str(c["question"])
                if qtext.lower() in seen:
                    continue
                seen.add(qtext.lower())
                rec = GeneratedQuestionRecord(
                    id=f"q_{uuid.uuid4().hex[:8]}",
                    call_id=call_id,
                    question=qtext,
                    priority=int(c["priority"]),  # type: ignore[arg-type]
                    category=str(c["category"]),
                    reason=str(c["reason"]),
                    policy_source=c.get("policy_source") if isinstance(c.get("policy_source"), str) else None,
                )
                existing.append(rec)
                new_records.append(rec)
            # Return full prioritized list (unanswered first, then answered) capped nicely.
            ordered = sorted(existing, key=lambda q: (q.is_answered, -q.priority))[:max_questions]
        return ordered, policies

    def record_answer(self, call_id: str, question_id: str, answer_note: str, agent_response: str = "") -> Optional[GeneratedQuestionRecord]:
        with self._lock:
            items = self._call_questions.get(call_id, [])
            for q in items:
                if q.id == question_id:
                    q.is_answered = True
                    q.answer_note = answer_note.strip()
                    q.agent_response = agent_response.strip()
                    q.answered_at = datetime.now(timezone.utc).isoformat()
                    return q
        return None

    def get_qa_notes(self, call_id: str) -> List[Dict[str, object]]:
        with self._lock:
            return [q.to_dict() for q in self._call_questions.get(call_id, [])]

    def erase_call(self, call_id: str) -> int:
        with self._lock:
            items = self._call_questions.pop(call_id, [])
            return len(items)
