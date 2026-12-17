import React from 'react';
import type { TdsSheet } from '../../domain/tds/tdsSheetModel';
import { cableHeroSvgMarkup } from './tdsDiagrams';
import { ElsewedyHelalWordmark } from './ElsewedyHelalWordmark';
import { SPECIFICATION_HEADERS, electricalHeaders } from '../../domain/tds/tdsTableLabels';
import { TDS_ICON_PATHS, TDS_PALETTE as P, TDS_SHEATH_SWATCH } from '../../domain/tds/tdsPalette';

/**
 * Printable A4 Technical Data Sheet. Product document only: it never shows a customer name or logo.
 * The DRAFT notice appears only while the cable is not approved by the Technical Office.
 */

export const TDS_CSS = `
@page { size: A4 portrait; margin: 0; }
.tds-root { font-family: Inter, 'Segoe UI', Arial, sans-serif; color: ${P.text}; }
.tds-root, .tds-root * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.tds-page { position: relative; box-sizing: border-box; width: 210mm; height: 296.5mm; padding: 9mm 11mm 0; background: #fff; overflow: hidden; page-break-after: avoid; }
.tds-head { display: flex; justify-content: space-between; align-items: center; gap: 6mm; box-sizing: border-box; height: 31mm; margin: -9mm -11mm 0; padding: 0 11mm 0 9.5mm; background: linear-gradient(180deg, rgba(255,255,255,0.08) 0, rgba(255,255,255,0) 17mm), ${P.navy}; border-bottom: 0.9mm solid ${P.accent}; }
.tds-brand { display: flex; align-items: center; gap: 4mm; flex: none; }
.tds-logo { height: 15mm; width: auto; }
.tds-brand-rule { width: 0.2mm; height: 13mm; background: rgba(255,255,255,0.35); }
.tds-wordmark { height: 10mm; width: auto; margin-left: 0.5mm; }
.tds-title { text-align: right; min-width: 0; }
.tds-title h1 { margin: 0; font-size: 5.4mm; letter-spacing: 1.25mm; font-weight: 800; color: ${P.white}; }
.tds-title .tds-category { margin-top: 0.6mm; font-size: 3mm; letter-spacing: 0.55mm; color: #9cc3ee; }
.tds-draft-row { display: flex; justify-content: flex-end; margin-top: 1.6mm; }
.tds-draft { padding: 0.8mm 2mm; border-radius: 2mm; background: #fdeceb; font-size: 2.3mm; font-weight: 700; color: ${P.draftRed}; }
.tds-meta { margin-top: 0.8mm; font-size: 2.3mm; color: #dbe6f4; }
.tds-meta b { font-weight: 700; }
.tds-hero { display: flex; justify-content: space-between; margin-top: 2mm; gap: 6mm; }
.tds-designation { font-size: 16mm; line-height: 1; font-weight: 900; color: ${P.blue}; letter-spacing: -0.5mm; }
.tds-volts { font-size: 9.6mm; line-height: 1.05; font-weight: 900; color: ${P.accent}; margin-top: 0.5mm; }
.tds-keyspecs { margin-top: 2mm; font-size: 2.9mm; color: ${P.blue}; }
.tds-keyspecs span::before { content: '•'; color: ${P.accent}; margin: 0 1.2mm 0 0; }
.tds-keyspecs span { margin-right: 3mm; }
.tds-legend { list-style: none; margin: 0; padding: 0; min-width: 52mm; }
.tds-legend li { display: flex; align-items: center; gap: 2.2mm; margin-bottom: 1.8mm; font-size: 2.7mm; color: ${P.muted}; }
.tds-legend .n { display: inline-flex; width: 4.4mm; height: 4.4mm; border-radius: 50%; background: ${P.blue}; color: #fff; font-size: 2.4mm; font-weight: 700; align-items: center; justify-content: center; flex: none; }
.tds-diagram { height: 41mm; margin: 2mm 0 0; }
.tds-hero > div:first-child { flex: 1 1 0; min-width: 0; }
/* Many layers (MV / armoured): two-column legend and denser text so the sheet still fits on one A4 page */
.tds-compact .tds-legend { column-count: 2; column-gap: 4mm; min-width: 100mm; }
.tds-compact .tds-legend li { break-inside: avoid; margin-bottom: 1.2mm; font-size: 2.5mm; }
.tds-compact .tds-diagram { height: 36mm; margin-top: 1mm; }
.tds-compact .tds-grid { margin-top: 2mm; gap: 2.2mm; }
.tds-compact .tds-grid.cols3 { grid-template-columns: 1.15fr 1.25fr 0.9fr; }
.tds-compact .tds-card { padding: 1.8mm 2.2mm; }
.tds-compact .tds-card ol, .tds-compact .tds-card ul { font-size: 2.05mm; line-height: 1.3; }
.tds-compact .tds-card li { margin-bottom: 0.7mm; }
.tds-compact .tds-card table { font-size: 2.05mm; }
.tds-compact .tds-card td, .tds-compact .tds-card th { padding: 0.6mm 0.9mm; }
.tds-compact .tds-card h2 { margin: -1.8mm -2.2mm 1.2mm; padding: 0.7mm 2.2mm; }
.tds-compact .tds-small { font-size: 1.8mm; }
.tds-grid { display: grid; gap: 2.6mm; margin-top: 2.6mm; }
.tds-grid.cols3 { grid-template-columns: 1.25fr 1fr 1fr; }
.tds-grid.cols3b { grid-template-columns: 1fr 1.1fr 0.9fr; }
.tds-grid.cols2 { grid-template-columns: 1.12fr 1fr; }
.tds-card { border: 0.25mm solid ${P.panel}; border-radius: 2mm; overflow: hidden; padding: 2.2mm 2.6mm; background: #fff; min-width: 0; }
.tds-card h2 { margin: -2.2mm -2.6mm 1.8mm; padding: 0.85mm 2.6mm; font-size: 2.9mm; letter-spacing: 0.25mm; white-space: nowrap; overflow: hidden; font-weight: 800; color: ${P.white}; background: ${P.navy}; border-bottom: 0.3mm solid ${P.accent}; border-radius: 1.75mm 1.75mm 0 0; }
.tds-card table { width: 100%; border-collapse: collapse; font-size: 2.3mm; table-layout: fixed; }
.tds-card td, .tds-card th { border: 0.2mm solid ${P.rule}; padding: 0.9mm 1.1mm; text-align: left; vertical-align: top; word-wrap: break-word; }
.tds-card th { background: ${P.panel}; font-weight: 700; color: ${P.navy}; font-size: 1.85mm; line-height: 1.2; }
.tds-card .k { width: 33%; font-weight: 700; background: ${P.rowShade}; }
.tds-card ul, .tds-card ol { margin: 0; padding-left: 3.6mm; font-size: 2.3mm; line-height: 1.38; }
.tds-card li { margin-bottom: 1.1mm; }
.tds-card ul.dots { list-style: none; padding-left: 0; }
.tds-card ul.dots li { display: flex; gap: 1.6mm; }
.tds-card ul.dots li::before { content: ''; flex: none; width: 1.5mm; height: 1.5mm; border-radius: 50%; background: ${P.blue}; margin-top: 0.95mm; }
.tds-card ol.steps { list-style: none; counter-reset: step; padding-left: 0; }
.tds-card ol.steps li { display: flex; gap: 1.8mm; counter-increment: step; }
.tds-card ol.steps li::before { content: counter(step) '.'; font-weight: 800; color: ${P.navy}; min-width: 3mm; }
.tds-small { font-size: 2mm; color: ${P.muted}; margin-top: 1.1mm; line-height: 1.3; }
.tds-marking b { display: block; font-size: 2.5mm; }
.tds-marking div { font-size: 2.3mm; margin-top: 0.5mm; }
.tds-swatch { display: flex; align-items: center; gap: 2.6mm; font-size: 2.5mm; }
.tds-swatch .disc { width: 12mm; height: 12mm; border-radius: 50%; border: 0.5mm solid ${P.text}; flex: none; }
.tds-temps { font-size: 2.3mm; margin-bottom: 1.4mm; }
.tds-temps div { display: flex; justify-content: space-between; gap: 3mm; }
.tds-temps b { font-weight: 800; }
.tds-sign { position: absolute; left: 11mm; right: 11mm; bottom: 12mm; display: flex; justify-content: space-between; align-items: flex-end; font-size: 2.4mm; }
.tds-sign .who b { display: block; color: ${P.navy}; font-weight: 800; }
.tds-sign .who span { color: ${P.blue}; font-weight: 700; display: block; margin-top: 1mm; }
.tds-icons { display: flex; gap: 5mm; }
.tds-icons .ic { text-align: center; width: 23mm; }
.tds-icons svg { width: 8mm; height: 8mm; }
.tds-icons .t { font-size: 1.8mm; font-weight: 700; color: ${P.muted}; line-height: 1.2; }
.tds-icons .s { font-size: 1.7mm; color: ${P.muted}; line-height: 1.2; }
.tds-strip { position: absolute; left: 0; right: 0; bottom: 0; height: 8mm; background: ${P.navy}; color: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 11mm; font-size: 2.4mm; font-weight: 800; letter-spacing: 0.3mm; }
`;

const BULLETS = (items: string[]) => (
  <ul className="dots">
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
);


const IconSvg: React.FC<{ paths: readonly string[]; fill?: string; stroke?: string; strokeWidth?: number }> = ({ paths, fill = 'none', stroke, strokeWidth }) => (
  <svg viewBox="0 0 24 24" fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {paths.map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);
const IconTemperature = () => <IconSvg paths={TDS_ICON_PATHS.temperature} stroke={P.accent} strokeWidth={1.8} />;
const IconFlame = () => <IconSvg paths={TDS_ICON_PATHS.flame} fill={P.draftRed} />;
const IconBend = () => <IconSvg paths={TDS_ICON_PATHS.bend} stroke={P.accent} strokeWidth={2} />;

/** White Energya Cables logo for the navy header band (the same artwork the server PDF uses). */
export const TDS_LOGO_PATH = '/brand/energya-cables-logo-white.png';

export const TdsDocument: React.FC<{ sheet: TdsSheet; logoSrc?: string }> = ({ sheet, logoSrc = TDS_LOGO_PATH }) => {
  const e = sheet.electrical;
  const spec = sheet.specification;
  return (
    <div className="tds-root">
      <article className={`tds-page${sheet.legend.length > 6 ? ' tds-compact' : ''}`} aria-label={`Technical Data Sheet ${sheet.materialNumber}`}>
        <header className="tds-head">
          <div className="tds-brand">
            <img className="tds-logo" src={logoSrc} alt="Energya Cables" />
            <span className="tds-brand-rule" aria-hidden="true" />
            <ElsewedyHelalWordmark className="tds-wordmark" />
          </div>
          <div className="tds-title">
            <h1>TECHNICAL DATA SHEET</h1>
            <div className="tds-category">{sheet.categoryTitle}</div>
            <div className="tds-meta">
              <b>Document:</b> {sheet.documentNumber} · <b>Rev.</b> {sheet.revision} · <b>Issued:</b> {sheet.issued}
            </div>
            <div className="tds-meta">
              <b>Material no.:</b> {sheet.materialNumber}
            </div>
          </div>
        </header>
        {sheet.draft && (
          <div className="tds-draft-row">
            <div className="tds-draft">{sheet.draftNotice}</div>
          </div>
        )}

        <section className="tds-hero">
          <div>
            <div className="tds-designation">{sheet.designation}</div>
            <div className="tds-volts">{sheet.voltageLabel}</div>
            <div className="tds-keyspecs">
              {sheet.keySpecs.map((spec) => (
                <span key={spec}>{spec}</span>
              ))}
            </div>
          </div>
          <ul className="tds-legend" aria-label="Layer legend">
            {sheet.legend.map((layer) => (
              <li key={layer.n}>
                <span className="n">{layer.n}</span>
                {layer.label}
              </li>
            ))}
          </ul>
        </section>

        <div className="tds-diagram" dangerouslySetInnerHTML={{ __html: cableHeroSvgMarkup(sheet) }} />

        <div className="tds-grid cols3">
          <section className="tds-card">
            <h2>GENERAL INFORMATION</h2>
            <table>
              <tbody>
                {sheet.general.map((row) => (
                  <tr key={row.label}>
                    <td className="k">{row.label}</td>
                    <td>{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="tds-small">* Tapes may be used when necessary</div>
          </section>
          <section className="tds-card">
            <h2>CONSTRUCTION</h2>
            <ol className="steps">
              {sheet.construction.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          </section>
          <section className="tds-card">
            <h2>TESTS</h2>
            {BULLETS(sheet.tests)}
          </section>
        </div>

        <div className="tds-grid cols3b">
          <section className="tds-card tds-marking">
            <h2>CABLE MARKING</h2>
            <b>{sheet.marking.brand}</b>
            <div>{sheet.marking.line1}</div>
            <div>{sheet.marking.line2}</div>
            <div>{sheet.marking.meter}</div>
            <div className="tds-small">{sheet.marking.note}</div>
          </section>
          <section className="tds-card">
            <h2>PACKING</h2>
            {BULLETS(sheet.packing)}
          </section>
          <section className="tds-card">
            <h2>SHEATHING MATERIAL / COLOR</h2>
            <div className="tds-swatch">
              <span className="disc" style={{ background: TDS_SHEATH_SWATCH[sheet.sheathing.colour] || TDS_SHEATH_SWATCH.Black }} />
              <div>
                <b>
                  {sheet.sheathing.material} / {sheet.sheathing.colour}
                </b>
                <div className="tds-small">{sheet.sheathing.note}</div>
              </div>
            </div>
          </section>
        </div>

        <div className="tds-grid cols2">
          <section className="tds-card">
            <h2>ELECTRICAL DATA</h2>
            <div className="tds-temps">
              {sheet.electricalTemps.map((t) => (
                <div key={t.label}>
                  <span>{t.label}</span>
                  <b>{t.value}</b>
                </div>
              ))}
            </div>
            <table>
              <thead>
                <tr>
                  {electricalHeaders(sheet.electricalTemps[0].value.replace(' °C', '')).map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{e.size}</td>
                  <td>{e.r20}</td>
                  <td>{e.rTheta}</td>
                  <td>{e.reactance}</td>
                  <td>{e.capacitance}</td>
                  <td>{e.chargingCurrent}</td>
                  <td>{e.dielectricLoss}</td>
                  <td>{e.currentAir}</td>
                  <td>{e.currentGround}</td>
                </tr>
              </tbody>
            </table>
            <div className="tds-small">{sheet.electricalNote}</div>
          </section>
          <section className="tds-card">
            <h2>SPECIFICATIONS</h2>
            <table>
              <thead>
                <tr>
                  {SPECIFICATION_HEADERS.map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{spec.coresBySize}</td>
                  <td>{spec.overallDiameter}</td>
                  <td>{spec.weight}</td>
                  <td>{spec.bendingRadius}</td>
                  <td>{spec.screenCsa}</td>
                  <td>{spec.packingType}</td>
                </tr>
              </tbody>
            </table>
            {sheet.specificationNotes.map((note) => (
              <div className="tds-small" key={note}>
                {note}
              </div>
            ))}
          </section>
        </div>

        <footer className="tds-sign">
          <div className="who">
            <b>Prepared By:</b>
            <span>{sheet.preparedBy}</span>
          </div>
          <div className="who">
            <b>Date:</b>
            <span>{sheet.date}</span>
          </div>
          <div className="tds-icons">
            {sheet.icons.map((icon) => (
              <div className="ic" key={icon.key}>
                {icon.key === 'temperature' ? <IconTemperature /> : icon.key === 'flame' ? <IconFlame /> : <IconBend />}
                <div className="t">{icon.title}</div>
                <div className="s">{icon.subtitle}</div>
              </div>
            ))}
          </div>
        </footer>
        <div className="tds-strip">
          <span>ENERGYA CABLES · ELSEWEDY HELAL</span>
          <span>POWERING CONNECTIONS. ENERGIZING GENERATIONS.</span>
        </div>
      </article>
    </div>
  );
};
