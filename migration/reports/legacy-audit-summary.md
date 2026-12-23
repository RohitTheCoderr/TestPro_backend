# Legacy Data Audit Summary

Generated: 2026-12-23T08:25:22.730Z

> Read-only audit. No source or target database records were modified. User records were counted only; no personal fields or password hashes are included.

## Legacy database: TestProUpdate

| Collection/entity | Count |
|---|---:|
| categories | 13 |
| exams | 14 |
| tests | 56 |
| users | 4 |
| attempts | 20 |

Distinct `test_type` values: ["mock","practice","previous year"]
Legacy tests with missing/broken exam references: 0 / 2
Broken Exam → Category references: 0
Broken Attempt → User references: 5
Broken Attempt → Test references: 0
Question records with missing/invalid IDs: 0
Question records with invalid answer indexes: 5

### Test distribution by exam

| Exam ID | Exam | Category | Tests |
|---|---|---|---:|
| 6ac1093eae31d3050a4c1dbb | (BPSC) School Teacher TRE 4.0 | State Exams | 3 |
| 6ac1395b2c72cc8d4478b7b5 | Bihar STET | State Exams | 4 |
| 69942f151b4a6b26c8769158 | CGL | SSC | 4 |
| 69942ee61b4a6b26c8769152 | CHSL | SSC | 1 |
| 6ac1e332a62cb4e1327f6f81 | Data Structures | Computer Science | 18 |
| 6b218861f24e4d4c91e17f4e | Database Management System (DBMS) | Computer Science | 2 |
| 6ac35b73110fd0190f227688 | Logical Reasoning | Aptitude Test | 1 |
| 69942e5d1b4a6b26c876914d | MTS  | SSC | 1 |
| 6ac363ff110fd0190f2281d4 | Operating System | Computer Science | 16 |
| 6ac35796110fd0190f227530 | Quantitative Aptitude | Aptitude Test | 1 |
| 699d562647f47e639f1bbf2c | Railway Group-D | INDIAN RAILWAY | 1 |
| 6b23af97e2515cea05321c21 | Self topic wise practice | History | 2 |

### Test distribution by category

| Category ID | Category | Tests |
|---|---|---:|
| 6ac356e3110fd0190f227521 | Aptitude Test | 2 |
| 6ac1dd68c3e8ab50bb3f4d64 | Computer Science | 36 |
| 6b23af39e2515cea05321c15 | History | 2 |
| 69942f501b4a6b26c876915d | INDIAN RAILWAY | 1 |
| 69942e1e1b4a6b26c8769148 | SSC | 6 |
| 69b8f471fa18916f81bf9757 | State Exams | 7 |

### Slug checks

| Entity | Missing | Invalid format | Duplicate normalized slugs |
|---|---:|---:|---:|
| categories | 0 | 8 | 0 |
| exams | 0 | 7 | 0 |

## Existing V2 database: testpro_v2_dev

| Collection/entity | Count |
|---|---:|
| categories | 2 |
| exams | 1 |
| subjects | 1 |
| topics | 2 |
| examPatterns | 2 |
| questions | 15 |
| tests | 2 |

V2 Question legacyReference values: 0
V2 Test legacyTestID values: 0
Legacy tests with proposed mapping rows: 107
Potential collision groups reported: 2

## Review guidance

- Review all entries in `proposed-mapping.json`; every mapping starts with `approved: false` and `reviewRequired: true`.
- Language script signals are heuristics, not language detection. The V1 schema has no language field.
- Confirm duration units, price units, PYQ fields, subject/topic identity, and all ID/slug collisions against source records and application behavior before designing M2.
- Detailed per-test/question diagnostics, safe entity IDs, references, and collision records are in `legacy-audit.json`.
