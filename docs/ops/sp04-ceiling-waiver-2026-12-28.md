{\rtf1\ansi\ansicpg1252\cocoartf2822
\cocoatextscaling0\cocoaplatform0{\fonttbl\f0\fswiss\fcharset0 Helvetica;}
{\colortbl;\red255\green255\blue255;}
{\*\expandedcolortbl;;}
\margl1440\margr1440\vieww11520\viewh8400\viewkind0
\pard\tx720\tx1440\tx2160\tx2880\tx3600\tx4320\tx5040\tx5760\tx6480\tx7200\tx7920\tx8640\pardirnatural\partightenfactor0

\f0\fs24 \cf0 # SP-04 Waiver Record \'97 Degraded-Route Ceiling\
\
- **Date:** 2026-12-28\
- **Operator:** Pete Duhon\
- **Service / Branch:** `skia-api` (`feat/sp04-ceiling-sentinel` / `main`)\
- **Env Setting:** `POROS_DEGRADED_CEILING_USD=off` (default when unset remains `10`, fail-closed)\
- **Evidence Tag:** `ceilingWaiver=true`\
- **Rationale:** Relayer inventory is bounded (~1.14 USDC on Unichain `130`), so the inventory balance acts as the practical upper bound during low-volume testing.\
- **Follow-up / Exit Criteria:** Re-evaluate before scaling funded volume; funded end-to-end desk run remains explicitly deferred.}