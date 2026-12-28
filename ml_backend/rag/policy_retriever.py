"""Hybrid RAG policy retriever (BM25 + optional sentence-transformers/FAISS dense index)."""

from __future__ import annotations

import math
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple


@dataclass
class PolicyChunk:
    chunk_id: str
    source: str
    section: str
    claim_type: str
    text: str


@dataclass
class RetrievedPolicy:
    chunk_id: str
    source: str
    section: str
    claim_type: str
    text: str
    score: float
    backend: str

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def _tokenize(text: str) -> List[str]:
    return [t for t in re.findall(r"[a-z0-9]{2,}", text.lower()) if t not in {"the", "and", "for", "with", "that", "this", "are", "from", "not"}]


def _infer_doc_claim_type(filename: str, section: str) -> str:
    s = f"{filename} {section}".lower()
    for t in ("auto", "home", "health", "life", "commercial", "liability"):
        if t in s:
            return t
    return "general"


class PolicyRetriever:
    """Loads markdown/txt policy handbooks and retrieves top-k relevant clauses via BM25 (+ optional dense vectors)."""

    def __init__(self, policies_dir: Path, embedding_model: Optional[str] = None, enable_dense: bool = False) -> None:
        self.policies_dir = Path(policies_dir)
        self.chunks: List[PolicyChunk] = []
        self._doc_tokens: List[List[str]] = []
        self._idf: Dict[str, float] = {}
        self._avgdl: float = 1.0
        self._dense_model = None
        self._faiss_index = None
        self.backend = "bm25"
        self._load_chunks()
        self._build_bm25()
        if enable_dense and embedding_model:
            self._try_build_dense(embedding_model)

    def _load_chunks(self) -> None:
        if not self.policies_dir.exists():
            return
        for path in sorted(self.policies_dir.glob("*.md")):
            raw = path.read_text(encoding="utf-8")
            sections = re.split(r"\n(?=#{1,3}\s+)", raw)
            for idx, sec in enumerate(sections):
                sec = sec.strip()
                if not sec:
                    continue
                lines = sec.splitlines()
                heading = lines[0].lstrip("#").strip() if lines[0].startswith("#") else path.stem
                body = "\n".join(lines[1:]).strip() if lines[0].startswith("#") else sec
                if not body:
                    continue
                self.chunks.append(
                    PolicyChunk(
                        chunk_id=f"{path.stem}_{idx}",
                        source=path.name,
                        section=heading,
                        claim_type=_infer_doc_claim_type(path.stem, heading),
                        text=body,
                    )
                )

    def _build_bm25(self) -> None:
        self._doc_tokens = [_tokenize(f"{c.section} {c.text}") for c in self.chunks]
        n = len(self._doc_tokens)
        if n == 0:
            return
        self._avgdl = sum(len(d) for d in self._doc_tokens) / max(n, 1)
        df: Dict[str, int] = {}
        for toks in self._doc_tokens:
            for t in set(toks):
                df[t] = df.get(t, 0) + 1
        self._idf = {t: math.log((n - c + 0.5) / (c + 0.5) + 1.0) for t, c in df.items()}

    def _try_build_dense(self, model_name: str) -> None:
        try:
            import faiss  # type: ignore
            import numpy as np
            from sentence_transformers import SentenceTransformer  # type: ignore

            if not self.chunks:
                return
            model = SentenceTransformer(model_name)
            texts = [f"{c.section}\n{c.text}" for c in self.chunks]
            emb = model.encode(texts, normalize_embeddings=True).astype(np.float32)
            idx = faiss.IndexFlatIP(emb.shape[1])
            idx.add(emb)
            self._dense_model = model
            self._faiss_index = idx
            self.backend = "hybrid_bm25_faiss"
        except Exception:
            self.backend = "bm25"

    def _bm25_scores(self, query: str) -> List[float]:
        q_toks = _tokenize(query)
        k1, b = 1.5, 0.75
        scores: List[float] = []
        for toks in self._doc_tokens:
            dl = len(toks)
            tf: Dict[str, int] = {}
            for t in toks:
                tf[t] = tf.get(t, 0) + 1
            s = 0.0
            for qt in q_toks:
                if qt not in tf:
                    continue
                f = tf[qt]
                idf = self._idf.get(qt, 0.0)
                s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / max(self._avgdl, 1.0)))
            scores.append(s)
        return scores

    def retrieve(self, query: str, claim_type: Optional[str] = None, top_k: int = 3) -> List[RetrievedPolicy]:
        if not self.chunks:
            return []
        bm25 = self._bm25_scores(query)
        max_bm = max(bm25) or 1.0
        combined = [s / max_bm for s in bm25]

        if self._dense_model is not None and self._faiss_index is not None:
            import numpy as np

            q_emb = self._dense_model.encode([query], normalize_embeddings=True).astype(np.float32)
            sims, idxs = self._faiss_index.search(q_emb, len(self.chunks))
            dense_scores = [0.0] * len(self.chunks)
            for sim, idx in zip(sims[0], idxs[0]):
                if 0 <= idx < len(self.chunks):
                    dense_scores[idx] = max(0.0, float(sim))
            combined = [0.45 * b + 0.55 * d for b, d in zip(combined, dense_scores)]

        if claim_type:
            ct = claim_type.lower()
            combined = [s + (0.25 if c.claim_type == ct else 0.0) for s, c in zip(combined, self.chunks)]

        ranked: List[Tuple[int, float]] = sorted(enumerate(combined), key=lambda kv: -kv[1])[:top_k]
        return [
            RetrievedPolicy(
                chunk_id=self.chunks[i].chunk_id,
                source=self.chunks[i].source,
                section=self.chunks[i].section,
                claim_type=self.chunks[i].claim_type,
                text=self.chunks[i].text,
                score=round(float(score), 4),
                backend=self.backend,
            )
            for i, score in ranked
        ]
