# Reusable Genealogy Research Prompt Templates

These vendor-agnostic prompts can be used with any AI assistant or Research Agent to keep findings structured, honest, and ready for Family Archive.

---

## 1. Person Research Pass

```text
Research [FULL NAME] (approx. birth [YEAR], known locations: [CITY/STATE]).
Follow this strict record order:
1. Census records (household, neighbors, occupation, immigration/naturalization)
2. Vital records (birth, marriage, death — prioritize county originals)
3. Obituaries and funeral-home notices
4. Cemetery lot/sexton records
5. Immigration & naturalization records
6. Military draft/service records
7. City directories (year-by-year address + occupation)
8. Local newspapers, church, school, and employer records

Rules:
- Grade every claim: record-verified (image seen), family-confirmed, or open-lead.
- Never treat an index, transcription, or online tree as record-verified.
- For every negative result, log: source searched, date, spelling variants tried, and next angle.
- If two sources conflict, keep both and name the specific decider record that would settle it.
- Protect living people: town-level only, birth year only, no street addresses.
```

---

## 2. Conflict Resolution Memo

```text
Compare these conflicting records for [PERSON]:
- Source A: [CLAIM + CITATION]
- Source B: [CLAIM + CITATION]

Output:
1. Which record was created closest to the event?
2. Who was the likely informant and how reliable was their knowledge?
3. What single decider record would conclusively resolve the conflict?
4. Proposed display grade (Conflicted / Provisional / Established) and draft source_line.
```

---

## 3. Documentary Script Draft

```text
Write a 10-minute documentary script using ONLY the verified claims provided below.
Requirements:
- Distinguish clearly between established facts, family stories, and open leads.
- Mark visual cues: [DOC: filename | highlight="exact line"], [PHOTO: filename | caption="..."].
- Never invent dialogue, prices, or unproven relationships.
- Keep narration warm, grounded, and conversational (not flowery or textbook-stiff).
```
