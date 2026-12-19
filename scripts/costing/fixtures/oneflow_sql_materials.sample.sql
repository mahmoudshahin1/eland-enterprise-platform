--
-- Invented sample in the shape pg_restore writes for OneFlow sql_materials (values are made up for tests).
--

COPY public.sql_materials (code, description, price, currency, addon, clearance, clearance_pct, factor, metal, changed_at, changed_by) FROM stdin;
ALR1	Aluminium rod sample	1000	USD	0	0	0	1	AL	2026-11-20T10:00:00.000Z	tester
CUR1	Copper rod sample	2000	USD	0	0	0	1	CU	2026-11-20T10:00:00.000Z	tester
XLS1	XLPE sample\twith tab	1234.5	USD	10	0	0	1		2026-11-21T08:30:00.000Z	tester
PVS1	PVC sheath sample	900	EGP	0	0	0	1		2026-11-22T08:30:00.000Z	tester
TPS1	Tape sample	3100	EUR	0	0	0	1.05		\N	tester
NOP1	No price sample	\N	USD	0	0	0	1		2026-11-22T08:30:00.000Z	tester
ZER1	Zero price sample	0	USD	0	0	0	1		2026-11-22T08:30:00.000Z	tester
JPY1	Yen sample	500	JPY	0	0	0	1		2026-11-22T08:30:00.000Z	tester
UNK1	Not in Eland sample	700	USD	0	0	0	1		2026-11-22T08:30:00.000Z	tester
\.

