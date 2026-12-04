// ---------- IZVOZ NAROČIL MANDARIN (Excel in PDF) ----------

const EVRI = '#,##0.00 "€"'

function pripravi(posiljka, narocila) {
  const izdelki = posiljka.izdelki
  const naroc = Object.entries(narocila)
    .map(([email, n]) => ({ email, ...n }))
    .filter(n => Object.values(n.kolicine || {}).some(k => k > 0))
    .sort((a, b) => (a.ime || a.email).localeCompare(b.ime || b.email, 'sl'))
    .map(n => ({
      ...n,
      postavke: izdelki
        .filter(iz => n.kolicine?.[iz.id])
        .map(iz => ({ ime: iz.ime, cena: iz.cena, kolicina: n.kolicine[iz.id], znesek: n.kolicine[iz.id] * iz.cena })),
    }))
    .map(n => ({ ...n, znesek: n.postavke.reduce((v, p) => v + p.znesek, 0) }))

  const poIzdelkih = izdelki
    .map(iz => {
      const kolicina = naroc.reduce((v, n) => v + (n.kolicine?.[iz.id] || 0), 0)
      return { ...iz, kolicina, znesek: kolicina * iz.cena }
    })
    .filter(iz => iz.kolicina > 0)

  const skupaj = poIzdelkih.reduce((v, iz) => v + iz.znesek, 0)
  const placano = naroc.filter(n => n.placano).reduce((v, n) => v + n.znesek, 0)
  return { izdelki, naroc, poIzdelkih, skupaj, placano }
}

function imeDatoteke(posiljka, koncnica) {
  const osnova = (posiljka.naslov || 'narocilo-mandarin')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
  const d = new Date()
  const datum = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `${osnova}-${datum}.${koncnica}`
}

// ---------- EXCEL ----------
export async function izvoziExcel(posiljka, narocila, opis) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const { izdelki, naroc, poIzdelkih, skupaj, placano } = pripravi(posiljka, narocila)
  const B = (value) => ({ value, fontWeight: 'bold' })
  const E = (value, bold) => ({ value, type: Number, format: EVRI, ...(bold ? { fontWeight: 'bold' } : {}) })

  const glava = [
    [{ value: posiljka.naslov || 'Naročilo mandarin', fontWeight: 'bold', fontSize: 14 }],
    ...opis.map(v => [v]),
    [`Izvoženo: ${new Date().toLocaleString('sl-SI')}`],
    []
  ]

  // 1) Skupaj po izdelkih
  const list1 = [
    ...glava,
    [B('Izdelek'), B('Cena'), B('Količina'), B('Znesek')],
    ...poIzdelkih.map(iz => [iz.ime, E(iz.cena), iz.kolicina, E(iz.znesek)]),
    [B('SKUPAJ'), null, B(poIzdelkih.reduce((v, iz) => v + iz.kolicina, 0)), E(skupaj, true)],
    [],
    ['Plačano', null, null, E(placano)],
    ['Odprto', null, null, E(skupaj - placano)],
    ['Število naročnikov', null, null, naroc.length]
  ]

  // 2) Po naročnikih (vrstica za vsako postavko + vmesni seštevek)
  const list2 = [
    ...glava,
    [B('Naročnik'), B('Izdelek'), B('Količina'), B('Cena'), B('Znesek'), B('Plačano')]
  ]
  for (const n of naroc) {
    n.postavke.forEach((p, i) => {
      list2.push([i === 0 ? n.ime || n.email : null, p.ime, p.kolicina, E(p.cena), E(p.znesek), null])
    })
    list2.push([null, B(`Skupaj ${n.ime || ''}`), null, null, E(n.znesek, true), n.placano ? 'DA' : 'NE'])
    list2.push([])
  }
  list2.push([B('VSI SKUPAJ'), null, null, null, E(skupaj, true), null])

  // 3) Tabela: naročniki × izdelki (za razdelitev)
  const stolpci = poIzdelkih
  const list3 = [
    ...glava,
    [B('Naročnik'), ...stolpci.map(iz => B(iz.ime)), B('Znesek'), B('Plačano')],
    ...naroc.map(n => [
      n.ime || n.email,
      ...stolpci.map(iz => n.kolicine?.[iz.id] || null),
      E(n.znesek),
      n.placano ? 'DA' : 'NE'
    ]),
    [B('SKUPAJ'), ...stolpci.map(iz => B(iz.kolicina)), E(skupaj, true), null]
  ]

  await writeXlsxFile([
    { sheet: 'Skupaj', data: list1, columns: [{ width: 38 }, { width: 12 }, { width: 10 }, { width: 14 }] },
    { sheet: 'Po naročnikih', data: list2, columns: [{ width: 24 }, { width: 38 }, { width: 10 }, { width: 12 }, { width: 14 }, { width: 10 }] },
    { sheet: 'Tabela', data: list3, columns: [{ width: 24 }, ...stolpci.map(() => ({ width: 14 })), { width: 14 }, { width: 10 }] }
  ]).toFile(imeDatoteke(posiljka, 'xlsx'))

  return izdelki.length
}

// ---------- PDF (prek tiskanja v brskalniku) ----------
export function izvoziPdf(posiljka, narocila, opis) {
  const { naroc, poIzdelkih, skupaj, placano } = pripravi(posiljka, narocila)
  const v = (t) => String(t ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const e = (n) => (Number(n) || 0).toLocaleString('sl-SI', { style: 'currency', currency: 'EUR' })

  const html = `<!DOCTYPE html>
<html lang="sl"><head><meta charset="utf-8">
<title>${v(imeDatoteke(posiljka, 'pdf').replace('.pdf', ''))}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #1a1a1a; font-size: 11pt; margin: 0; }
  h1 { font-size: 18pt; margin: 0 0 4px; }
  h2 { font-size: 13pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #ff9f1a; }
  .opis { color: #555; margin: 2px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 6px 8px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }
  th { background: #fff3e0; font-size: 10pt; }
  .st { text-align: right; white-space: nowrap; }
  .vsota td { font-weight: 700; border-top: 2px solid #333; border-bottom: 0; }
  .povzetek { margin-top: 8px; color: #333; }
  .narocnik { page-break-inside: avoid; }
  .narocnik td { border-bottom: 1px solid #eee; }
  .narocnik .ime td { border-top: 1px solid #bbb; font-weight: 700; background: #fafafa; }
  .kljukica { display: inline-block; width: 13px; height: 13px; border: 1.5px solid #555; border-radius: 2px; vertical-align: -2px; }
  .placano { color: #1b8a4a; font-weight: 700; }
  .navodilo { background: #fff8e1; border: 1px solid #ffd180; padding: 10px 12px; border-radius: 6px; margin-bottom: 14px; font-size: 10pt; }
  @media print { .navodilo { display: none; } }
</style></head><body>
<div class="navodilo">V oknu za tiskanje izberi <b>Shrani kot PDF</b> (ali »Microsoft Print to PDF«) in klikni <b>Shrani</b>.</div>
<h1>${v(posiljka.naslov || 'Naročilo mandarin')}</h1>
${opis.map(o => `<p class="opis">${v(o)}</p>`).join('')}
<p class="opis">Izvoženo: ${v(new Date().toLocaleString('sl-SI'))}</p>

<h2>Skupaj po izdelkih</h2>
<table>
  <tr><th>Izdelek</th><th class="st">Cena</th><th class="st">Količina</th><th class="st">Znesek</th></tr>
  ${poIzdelkih.map(iz => `<tr><td>${v(iz.ime)}</td><td class="st">${e(iz.cena)}</td><td class="st">${iz.kolicina}</td><td class="st">${e(iz.znesek)}</td></tr>`).join('')}
  <tr class="vsota"><td>Skupaj</td><td></td><td class="st">${poIzdelkih.reduce((s, iz) => s + iz.kolicina, 0)}</td><td class="st">${e(skupaj)}</td></tr>
</table>
<p class="povzetek">Naročnikov: <b>${naroc.length}</b> · Plačano: <b>${e(placano)}</b> · Odprto: <b>${e(skupaj - placano)}</b></p>

<h2>Po naročnikih</h2>
<table>
  <tr><th>Naročnik / izdelek</th><th class="st">Količina</th><th class="st">Znesek</th><th class="st">Plačano</th><th class="st">Prevzeto</th></tr>
  ${naroc.map(n => `
    <tbody class="narocnik">
      <tr class="ime"><td>${v(n.ime || n.email)}</td><td></td><td class="st">${e(n.znesek)}</td>
        <td class="st">${n.placano ? '<span class="placano">✓ DA</span>' : '<span class="kljukica"></span>'}</td>
        <td class="st"><span class="kljukica"></span></td></tr>
      ${n.postavke.map(p => `<tr><td>&nbsp;&nbsp;${v(p.ime)}</td><td class="st">${p.kolicina} ×</td><td class="st">${e(p.znesek)}</td><td></td><td></td></tr>`).join('')}
    </tbody>`).join('')}
  <tr class="vsota"><td>Vsi skupaj</td><td></td><td class="st">${e(skupaj)}</td><td></td><td></td></tr>
</table>
<script>window.onload = () => setTimeout(() => window.print(), 300)</script>
</body></html>`

  const okno = window.open('', '_blank')
  if (!okno) {
    alert('Brskalnik je blokiral novo okno. Dovoli pojavna okna za to stran in poskusi znova.')
    return
  }
  okno.document.open()
  okno.document.write(html)
  okno.document.close()
}
