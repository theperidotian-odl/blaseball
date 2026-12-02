"""Builds the two workbooks from the CSVs written by `npm run league -- export`.
Usage: python3 build_workbooks.py <export dir> <out dir>
Rates (AVG, OBP, ERA ...) are formulas over the counting columns; counts are the sim's data."""
import csv, json, sys, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter as L
from openpyxl.worksheet.datavalidation import DataValidation

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
meta = json.load(open(f"{src}/meta.json"))
choices = json.load(open(f"{src}/pick-choices.json"))

FONT = "Arial"
HEAD_FILL = PatternFill("solid", fgColor="1F3A5F")
INPUT_FILL = PatternFill("solid", fgColor="FFF2CC")
LOCK_FILL = PatternFill("solid", fgColor="EDEDED")
f_body = Font(name=FONT, size=10)
f_head = Font(name=FONT, size=10, bold=True, color="FFFFFF")
f_bold = Font(name=FONT, size=10, bold=True)
f_title = Font(name=FONT, size=14, bold=True)

def num(s):
    if s == "": return None
    try:
        f = float(s); return int(f) if f == int(f) and "." not in s else f
    except ValueError:
        return s

def read(name):
    with open(f"{src}/{name}.csv", newline="") as fh:
        rows = list(csv.reader(fh))
    return rows[0], [[num(c) for c in r] for r in rows[1:]]

FMT = {"AVG": "0.000", "OBP": "0.000", "SLG": "0.000", "OPS": "0.000", "PCT": "0.000", "Opp AVG": "0.000",
       "ERA": "0.00", "WHIP": "0.00", "K/9": "0.00", "BB/9": "0.00", "H/9": "0.00", "K/BB": "0.00", "RS/G": "0.00", "RA/G": "0.00", "IP": "0.0"}

def rate_formulas(header, r):
    """{column name: formula} for sheet row r."""
    c = {h: f"{L(i+1)}{r}" for i, h in enumerate(header)}
    f = {}
    if "AB" in c and "OBP" in c:
        f["AVG"] = f'=IF({c["AB"]}=0,"",{c["H"]}/{c["AB"]})'
        f["OBP"] = f'=IF({c["PA"]}=0,"",({c["H"]}+{c["BB"]})/{c["PA"]})'
        f["SLG"] = f'=IF({c["AB"]}=0,"",({c["H"]}+{c["2B"]}+2*{c["3B"]}+3*{c["HR"]})/{c["AB"]})'
        f["OPS"] = f'=IF({c["PA"]}=0,"",N({c["OBP"]})+N({c["SLG"]}))'
    if "ERA" in c:
        outs = f'(INT({c["IP"]})*3+ROUND(MOD({c["IP"]},1)*10,0))'
        f["ERA"] = f'=IF({outs}=0,"",27*{c["ER"]}/{outs})'
        f["WHIP"] = f'=IF({outs}=0,"",3*({c["BB"]}+{c["H"]})/{outs})'
        f["K/9"] = f'=IF({outs}=0,"",27*{c["K"]}/{outs})'
        f["BB/9"] = f'=IF({outs}=0,"",27*{c["BB"]}/{outs})'
        f["H/9"] = f'=IF({outs}=0,"",27*{c["H"]}/{outs})'
        f["K/BB"] = f'=IF({c["BB"]}=0,"",{c["K"]}/{c["BB"]})'
        f["Opp AVG"] = f'=IF({c["BF"]}-{c["BB"]}=0,"",{c["H"]}/({c["BF"]}-{c["BB"]}))'
    if "W" in c and "L" in c and "PCT" in c:
        f["PCT"] = f'=IF({c["W"]}+{c["L"]}=0,"",{c["W"]}/({c["W"]}+{c["L"]}))'
    if "RS" in c and "Diff" in c:
        f["Diff"] = f'={c["RS"]}-{c["RA"]}'
    if "RS/G" in c:
        f["RS/G"] = f'=IF({c["W"]}+{c["L"]}=0,"",{c["RS"]}/({c["W"]}+{c["L"]}))'
        f["RA/G"] = f'=IF({c["W"]}+{c["L"]}=0,"",{c["RA"]}/({c["W"]}+{c["L"]}))'
    return f

def sheet(wb, title, header, rows, widths=None, formulas=True, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    for j, h in enumerate(header, 1):
        cell = ws.cell(1, j, h); cell.font = f_head; cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 30
    for i, row in enumerate(rows, 2):
        fm = rate_formulas(header, i) if formulas else {}
        for j, v in enumerate(row, 1):
            h = header[j-1]
            cell = ws.cell(i, j, fm.get(h, v)); cell.font = f_body
            if h in FMT: cell.number_format = FMT[h]
    for j, h in enumerate(header, 1):
        txt = max([len(str(h))] + [len(str(r[j-1])) for r in rows[:300] if r[j-1] is not None])
        ws.column_dimensions[L(j)].width = (widths or {}).get(h, min(max(txt + 2, 6), 26))
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{L(len(header))}{max(len(rows)+1, 2)}"
    return ws

# ---------------- public stats workbook ----------------
pub = Workbook()
about = pub.active; about.title = "About"
lines = [
 ("League stats", f_title),
 (f"Seasons played: {meta['seasons']}. Last playoffs ended {meta['lastPlayed'] or 'n/a'}.", f_body),
 ("", f_body),
 ("How to read this workbook", f_bold),
 ("Every tab has a filter row. Use the arrows on the header row to pick a Scope (Career or a single season), a Phase (Regular or Playoffs), a player or a team.", f_body),
 ("The Splits tabs break each line down by game conditions. Category is one of Time, Day, Date, Zodiac, Direction or Location; Value is the setting in that category (for example Time = Night, Day = Friday, Location = Home).", f_body),
 ("Head to Head and Batter vs Pitcher are all-time totals. Head to Head has one row per team per opponent, so filter either column to see a team's record against everyone.", f_body),
 ("Standings carry over between seasons: each home-versus-away matchup keeps its most recent result. Standings History holds each season's final table.", f_body),
 ("", f_body),
 ("Definitions", f_bold),
 ("PA = plate appearances. AB = PA minus walks. AVG = H / AB. OBP = (H + BB) / PA. SLG = total bases / AB. OPS = OBP + SLG.", f_body),
 ("RBI = runs that scored on the play (none on a double play). The sim has no errors, hit-by-pitch or sacrifices.", f_body),
 ("IP is written the baseball way: 6.2 means six and two thirds innings. ERA = 9 x ER / IP. Every run allowed is earned. WHIP = (BB + H) / IP.", f_body),
 ("W and L go to the two starting pitchers. Pitchers also bat, so they appear on the Batting tabs.", f_body),
 ("Streak is the current run of wins (W) or losses (L). Last 10 is the record in the final ten games of that scope.", f_body),
 ("A player's Team is the team they play for now.", f_body),
]
for i, (t, f) in enumerate(lines, 1):
    c = about.cell(i, 1, t); c.font = f; c.alignment = Alignment(wrap_text=True, vertical="top")
about.column_dimensions["A"].width = 120

order = ["Standings", "Team Records", "Batting", "Pitching", "Batting Splits", "Pitching Splits", "Team Splits",
         "Head to Head", "Batter vs Pitcher", "Standings History", "Playoff History", "Game Log"]
for name in order:
    h, rows = read(name)
    sheet(pub, name, h, rows)
pub.save(f"{out}/League Stats.xlsx")

# ---------------- command center ----------------
cc = Workbook()
readme = cc.active; readme.title = "Read me"
steps = [
 ("Command center", f_title),
 ("", f_body),
 ("Yellow cells are yours to edit. Grey columns (ID, Team, Role) are only there so you can find the player; the sim matches players by ID, so do not change them.", f_body),
 ("", f_body),
 ("Players tab", f_bold),
 ("Edit a name, any of the attributes (0 to 100) or any boon or bane (pick from the dropdown, or clear the cell for none).", f_body),
 ("Settings tab", f_bold),
 ("next_season_start is the first day of the next season. It must be a Monday, written YYYY-MM-DD, after the last playoffs ended. Leave it empty to start no season yet.", f_body),
 ("", f_body),
 ("To apply your changes", f_bold),
 ("1. On the Players tab choose File, Download, Comma-separated values (.csv).", f_body),
 ("2. Do the same on the Settings tab.", f_body),
 ("3. Run: npm run league -- apply --players-csv <players file> --settings-csv <settings file>", f_body),
 ("4. Run: npm run league -- play    (plays the next season on the date you set)", f_body),
 ("5. Run: npm run league -- export  to refresh this sheet and the public stats sheet.", f_body),
 ("The apply step checks every row first. If anything is invalid it changes nothing and names the row.", f_body),
]
for i, (t, f) in enumerate(steps, 1):
    c = readme.cell(i, 1, t); c.font = f; c.alignment = Alignment(wrap_text=True, vertical="top")
readme.column_dimensions["A"].width = 110

st = cc.create_sheet("Settings")
st.append(["setting", "value", "notes"])
for j in range(1, 4):
    st.cell(1, j).font = f_head; st.cell(1, j).fill = HEAD_FILL
st.append(["next_season_start", meta["nextSeasonStart"] or None,
           f"A Monday after {meta['lastPlayed'] or 'the last playoffs'}, as YYYY-MM-DD."])
st["A2"].font = f_body; st["C2"].font = f_body
st["B2"].font = Font(name=FONT, size=10, color="0000FF"); st["B2"].fill = INPUT_FILL
st["B2"].number_format = "@"
st["A4"] = "Last playoffs ended"; st["B4"] = meta["lastPlayed"] or None
st["A5"] = "Seasons played"; st["B5"] = meta["seasons"]
for a in ("A4", "B4", "A5", "B5"): st[a].font = f_body
st.column_dimensions["A"].width = 24; st.column_dimensions["B"].width = 16; st.column_dimensions["C"].width = 60

h, rows = read("command-center-players")
ws = cc.create_sheet("Players")
for j, name in enumerate(h, 1):
    c = ws.cell(1, j, name); c.font = f_head; c.fill = HEAD_FILL
    c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
ws.row_dimensions[1].height = 32
for i, row in enumerate(rows, 2):
    for j, v in enumerate(row, 1):
        c = ws.cell(i, j, v); c.font = f_body
        if j <= 3 or j == 4: c.fill = LOCK_FILL
        else: c.fill = INPUT_FILL
        if j in (1, 3, 4) or h[j-1].endswith(("-boon", "-bane")): c.number_format = "@"
n = len(rows) + 1
for j, name in enumerate(h, 1):
    ws.column_dimensions[L(j)].width = 8 if j in (1,) else 22 if j == 2 else 8 if j in (3, 4) else 14 if name.endswith(("-boon", "-bane")) else 13
ws.column_dimensions["D"].width = 10
ws.freeze_panes = "C2"
ws.auto_filter.ref = f"A1:{L(len(h))}{n}"
statcols = [j for j, name in enumerate(h, 1) if 5 <= j <= 4 + 26]
dv = DataValidation(type="decimal", operator="between", formula1="0", formula2="100", allow_blank=False,
                    showErrorMessage=True, errorTitle="Out of range", error="Attributes run from 0 to 100.")
ws.add_data_validation(dv)
dv.add(f"{L(statcols[0])}2:{L(statcols[-1])}{n}")
for j, name in enumerate(h, 1):
    if name.endswith(("-boon", "-bane")):
        cat = name.split("-")[0]
        d = DataValidation(type="list", formula1='"' + ",".join(choices[cat]) + '"', allow_blank=True,
                           showErrorMessage=True, errorTitle="Not a valid pick", error=f"Pick a {cat} value from the list, or clear the cell.")
        ws.add_data_validation(d); d.add(f"{L(j)}2:{L(j)}{n}")
cc.save(f"{out}/Command Center.xlsx")
print("ok")
