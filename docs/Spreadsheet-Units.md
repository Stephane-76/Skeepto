# Units in the spreadsheet

Skeepto is the first spreadsheet that includes units as part of the cell
value. A quantity is a magnitude plus a unit. Formulas keep that unit,
convert inside a family, and flag an incompatible operation.

Open the worked example:
[`examples/Units.sker`](../examples/Units.sker).

The engine types, JSON keys, and canvas paint path are described in
[`Spreadsheet-React-Classes.md`](./Spreadsheet-React-Classes.md).

---

## Why units belong in the cell

A spreadsheet cell usually holds a bare number. The unit lives in a label,
a comment, or a number format. `12` next to the word `m` is still `12`.
A formula can add meters to kilograms and return a number.

In Skeepto the cell stores both parts:

| Cell | Stored value |
|------|----------------|
| `12 m` | magnitude `12`, unit meter |
| `2.5 kg` | magnitude `2.5`, unit kilogram |
| `10 €` | magnitude `10`, unit euro |
| `12.5 m/s` | magnitude `12.5`, meter over second |

The grid paints the magnitude and the unit suffix (`m`, `kg`, `€`, `m/s`,
`cm²`). Increase and decrease decimal change the magnitude format and keep
the unit.

Apply a unit from **Tools → Unit**, or from the `unit:family:unit` menu.

---

## What formulas do with units

Length, mass, and time convert inside the family. The result stays in the
left unit.

| Formula | Result |
|---------|--------|
| `1 km + 500 m` | `1.5 km` |
| `1 m + 1000 mm` | `2 m` |
| `12 m * 13 m` | `156 m²` |
| `100 m / 8 s` | `12.5 m/s` |
| `12 € + 8 €` | `20 €` |
| `12 € / 4 €` | `3` |

`SUM`, `AVERAGE`, `MIN`, `MAX`, and `ABS` keep the unit.

An incompatible operation displays `#UNIT`, the same way `#DIV/0!`
replaces a numeric result:

| Formula | Result |
|---------|--------|
| `1 kg + 2 m` | `#UNIT` |
| `10 € + 5 $` | `#UNIT` (no currency conversion) |
| `10 € / 2 $` | `#UNIT` |
| `3 m * 2 kg` | `#UNIT` |

Money uses strict currency equality. There is no exchange-rate conversion.

---

## Example workbook: `examples/Units.sker`

[`examples/Units.sker`](../examples/Units.sker) is a `.sker` workbook that
exercises the unit engine. Open it with **File → Open** in the desktop app,
or with **File → Open** in the light version.

The file has two sheets.

### Sheet `Units`

Column **D** holds the formula. Column **E** holds the value computed by
the engine. Column **F** is a short note.

| Rows | Topic |
|------|--------|
| 6–20 | Length: products, SI sums, ratios, powers |
| 23–33 | Mass |
| 36–41 | Time |
| 44–49 | Money, same currency |
| 52–58 | Compound units (`m/s`, `km/h`) |
| 61–69 | Errors: mixed families, mixed currencies, divide by zero |
| 72–80 | `SUM`, `AVERAGE`, `MIN`, `MAX`, `ABS`, and a two-step chain |

Examples from that sheet:

- `D8` = `B8+C8` → `2.00 m` (`1 m + 1000 mm`)
- `D12` = `B12+C12` → `1.50 km` (`1 km + 500 m`)
- `D54` = `B54/C54` → `12.50 m/s`
- `D62` = `B62+C62` → `#UNIT` (`EUR + USD`)
- `D72` = `SUM(B72:C72)` → `7.00 kg`
- `D76` = `AVERAGE(B76:C76)` → `4.50 m`

### Sheet `Catalog`

One literal per supported unit: length, mass, time, money, then compound
and power samples (`m/s`, `km/h`, `m2`, `m3`, `cm2`).

---

## Families in the engine

| Family | Units | Conversion |
|--------|-------|------------|
| Length | µm, mm, cm, m, km | to meter |
| Mass | mg, g, kg, t | to gram |
| Time | ms, s, min, h, d, month, year | to second |
| Money | ISO 4217 currencies (`eur`, `usd`, `gpb`, `yen`, …) | none |

The C++ names are `tClassUnit` (the unit) and `tCellClassUnit` (the cell).
JsonView exposes the cell as `tCellUnit`.
