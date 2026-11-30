import { invoke } from '@tauri-apps/api/core'
import type { CashMovement, CashSession, Consignment, Receipt, Sale } from './api'
import { cashDueOf } from './cart'
import { Ticket } from './escpos'
import { fmt, fmtDate, PAYMENT_LABELS } from './money'
import type { Settings } from './settings'

export const inTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export const printerReady = (s: Settings): boolean =>
  s.printerMode === 'network' ? !!s.printerHost.trim() : s.printerMode === 'system' ? !!s.printerName.trim() : false

/** Abre o link no navegador do computador (comprovante em meia folha A4). */
export async function openInBrowser(url: string): Promise<void> {
  if (!inTauri()) {
    window.open(url, '_blank')
    return
  }
  await invoke('open_url', { url })
}

export async function sendToPrinter(s: Settings, bytes: number[]): Promise<void> {
  if (!inTauri()) throw new Error('A impressão só funciona no app instalado.')
  if (s.printerMode === 'network') {
    await invoke('print_network', { host: s.printerHost.trim(), port: Number(s.printerPort) || 9100, data: bytes })
  } else if (s.printerMode === 'system') {
    await invoke('print_system', { printer: s.printerName.trim(), data: bytes })
  } else {
    throw new Error('Nenhuma impressora configurada.')
  }
}

/** Bytes direto para uma impressora instalada (RAW): a matricial do carnê. */
export async function sendToSystemPrinter(printer: string, bytes: number[]): Promise<void> {
  if (!inTauri()) throw new Error('A impressão só funciona no app instalado.')
  if (!printer.trim()) throw new Error('Escolha a impressora do carnê em Configurações (F12).')
  await invoke('print_system', { printer: printer.trim(), data: bytes })
}

export async function listPrinters(): Promise<string[]> {
  if (!inTauri()) return []
  return invoke<string[]>('list_printers')
}

export interface StoreInfo {
  company: string
  operator: string
  address?: string | null
  phone?: string | null
}

function header(t: Ticket, store: StoreInfo, title: string) {
  t.align('center').bold(true).big(true).line(store.company).big(false).bold(false)
  if (store.address) t.wrap(store.address)
  if (store.phone) t.line(store.phone)
  t.bold(true).line(title).bold(false).align('left').rule()
}

export interface SaleTicketExtra extends StoreInfo {
  cashTendered?: number
}

export function saleTicket(s: Settings, sale: Sale, extra: SaleTicketExtra, openDrawer = false): number[] {
  const t = new Ticket(s.paperColumns)
  if (openDrawer) t.drawer()
  header(t, extra, `VENDA #${sale.code}`)
  t.line(sale.created_at_formatted)
  if (sale.customer) t.line(`Cliente: ${sale.customer.name}`)
  t.rule()
  for (const it of sale.items ?? []) {
    t.wrap(it.product_name)
    t.pair(`  ${it.quantity} x ${fmt(it.unit_price)}`, fmt(it.subtotal))
  }
  t.rule()
  if (sale.discount > 0) {
    t.pair('Subtotal', fmt(sale.subtotal))
    t.pair('Desconto', `-${fmt(sale.discount)}`)
  }
  t.bold(true).pair('TOTAL', fmt(sale.total)).bold(false)
  const credit = sale.credit_used ?? 0
  if (credit > 0) t.pair('Vale-troca', `-${fmt(credit)}`)
  const cashDue = cashDueOf(sale)
  if (sale.payment_type === 'misto' && sale.payment_methods?.length) {
    t.line('Pagamento:')
    for (const m of sale.payment_methods) t.pair(`  ${PAYMENT_LABELS[m.payment_type] ?? m.label}`, fmt(m.amount))
  } else {
    t.pair('Pagamento', sale.payment_label ?? PAYMENT_LABELS[sale.payment_type] ?? sale.payment_type)
  }
  if (extra.cashTendered && cashDue > 0 && extra.cashTendered > cashDue) {
    t.pair('Recebido', fmt(extra.cashTendered))
    t.pair('Troco', fmt(extra.cashTendered - cashDue))
  }
  const inst = sale.installments ?? []
  if (sale.payment_type === 'crediario' && inst.length) {
    t.rule().line('Parcelas:')
    for (const i of inst) {
      const paid = i.status === 'paid' ? ' (paga)' : ''
      t.pair(`  ${i.installment_number}a - ${fmtDate(i.due_date)}${paid}`, fmt(i.amount))
    }
  }
  t.rule().align('center').line(`Vendedor: ${extra.operator}`).line('Nao e documento fiscal').align('left')
  return t.cut().build()
}

export function receiptTicket(
  s: Settings,
  r: Receipt,
  extra: StoreInfo & { customer: string; secondCopy?: Date },
  openDrawer = false,
): number[] {
  const t = new Ticket(s.paperColumns)
  if (openDrawer) t.drawer()
  header(t, extra, `RECEBIMENTO #${r.code}`)
  // Reimpressão: marcada, para não passar por outro pagamento.
  if (extra.secondCopy) {
    t.align('center').bold(true).line('*** 2a VIA ***').bold(false)
    t.line(`Reimpresso em ${extra.secondCopy.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`).align('left').rule()
  }
  t.line(new Date(r.created_at).toLocaleString('pt-BR'))
  t.line(`Cliente: ${extra.customer}`).rule()
  t.pair('Parcelas', fmt(r.principal))
  if (r.surcharge > 0) t.pair('Juros/multa', fmt(r.surcharge))
  if (r.surcharge_waived > 0) t.pair('Juros dispensados', `-${fmt(r.surcharge_waived)}`)
  if (r.discount > 0) t.pair('Desconto', `-${fmt(r.discount)}`)
  t.bold(true).pair('TOTAL PAGO', fmt(r.total)).bold(false)
  for (const m of r.methods.filter((m) => m.type !== 'desconto')) t.pair(`  ${PAYMENT_LABELS[m.type] ?? m.type}`, fmt(m.amount))
  if (r.change > 0) t.pair('Troco', fmt(r.change))
  t.rule().align('center').line(`Vendedor: ${extra.operator}`).line('Nao e documento fiscal').align('left')
  return t.cut().build()
}

export function testTicket(s: Settings): number[] {
  const t = new Ticket(s.paperColumns)
  t.align('center').bold(true).line('Credix PDV').bold(false).line('Teste de impressao').align('left').rule()
  t.pair('Colunas', String(s.paperColumns)).line('0123456789'.repeat(Math.ceil(s.paperColumns / 10)).slice(0, s.paperColumns))
  return t.cut().build()
}

export function cashCloseTicket(s: Settings, c: CashSession, store: StoreInfo & { terminal: string }): number[] {
  const t = new Ticket(s.paperColumns)
  header(t, store, 'FECHAMENTO DE CAIXA')
  t.line(store.terminal)
  t.line(`Aberto: ${new Date(c.opened_at).toLocaleString('pt-BR')} - ${c.opened_by ?? ''}`)
  if (c.closed_at) t.line(`Fechado: ${new Date(c.closed_at).toLocaleString('pt-BR')} - ${c.closed_by ?? ''}`)
  t.rule()
  const sum = c.summary
  t.pair('Troco inicial', fmt(sum.opening))
  for (const m of sum.methods) if (m.count > 0 || m.type === 'dinheiro') t.pair(`${m.label} (${m.count})`, fmt(m.total))
  if (sum.suprimento > 0) t.pair('Suprimentos', `+${fmt(sum.suprimento)}`)
  if (sum.sangria > 0) t.pair('Sangrias', `-${fmt(sum.sangria)}`)
  if (sum.crediario_sold > 0) t.pair('Vendido no crediario', fmt(sum.crediario_sold))
  t.rule().bold(true).pair('Dinheiro esperado', fmt(sum.expected_cash)).bold(false)
  if (c.counted_cash !== null) {
    t.pair('Dinheiro contado', fmt(c.counted_cash))
    const d = c.difference ?? 0
    t.bold(true).pair(d === 0 ? 'Caixa bateu' : d < 0 ? 'FALTA' : 'SOBRA', fmt(Math.abs(d))).bold(false)
  }
  for (const m of c.movements) {
    t.line(`${m.type === 'sangria' ? 'Sangria' : 'Suprimento'} ${new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ${m.user ?? ''}`)
    t.pair(`  ${m.reason ?? ''}`, fmt(m.amount))
  }
  if (c.notes) t.rule().wrap(`Obs.: ${c.notes}`)
  t.feed(2).line('_'.repeat(Math.min(32, s.paperColumns))).line('Assinatura')
  return t.cut().build()
}

export function movementTicket(
  s: Settings,
  m: CashMovement,
  store: StoreInfo & { terminal: string },
  openDrawer = false,
): number[] {
  const t = new Ticket(s.paperColumns)
  if (openDrawer) t.drawer()
  header(t, store, m.type === 'sangria' ? 'SANGRIA' : 'SUPRIMENTO')
  t.line(store.terminal).line(new Date(m.created_at).toLocaleString('pt-BR'))
  t.bold(true).pair('Valor', fmt(m.amount)).bold(false)
  if (m.reason) t.wrap(`Motivo: ${m.reason}`)
  t.feed(2).line('_'.repeat(Math.min(32, s.paperColumns))).line(m.user ?? 'Assinatura')
  return t.cut().build()
}

/** Comprovante do condicional ou da reserva: as peças que saíram, o prazo e a assinatura. */
export function consignmentTicket(s: Settings, c: Consignment, store: StoreInfo): number[] {
  const t = new Ticket(s.paperColumns)
  const res = c.kind === 'reservation'
  header(t, store, `${res ? 'RESERVA' : 'CONDICIONAL'} #${c.code}`)
  t.line(new Date(c.created_at).toLocaleString('pt-BR'))
  if (c.customer) t.line(`Cliente: ${c.customer.name}`)
  if (c.customer?.phone_formatted) t.line(`Telefone: ${c.customer.phone_formatted}`)
  if (c.seller) t.line(`Vendedor: ${c.seller}`)
  t.bold(true).line(`${res ? 'Guardar até' : 'Devolver até'}: ${fmtDate(c.due_date)}`).bold(false).rule()
  for (const it of c.items) {
    t.wrap(`${it.name}${it.variant_label ? ` - ${it.variant_label}` : ''}`)
    t.pair(`  ${it.quantity} x ${fmt(it.unit_price)}${it.code ? `  ${it.code}` : ''}`, fmt(it.quantity * it.unit_price))
  }
  t.rule()
  t.pair('Peças', String(c.pieces))
  t.bold(true).pair('VALOR', fmt(c.total)).bold(false)
  t.rule()
  t.wrap(
    res
      ? `As peças acima ficam separadas na loja até ${fmtDate(c.due_date)}. Depois dessa data, voltam para a venda.`
      : `Levei as peças acima para provar e devolvo até ${fmtDate(c.due_date)} as que não ficar, em perfeito estado e com as etiquetas. As que ficarem serão cobradas.`,
  )
  if (c.notes) t.wrap(`Obs.: ${c.notes}`)
  t.feed(3).line('_'.repeat(Math.min(32, s.paperColumns))).line(c.customer?.name ?? 'Assinatura do cliente')
  t.align('center').line('Documento sem valor fiscal').align('left')
  return t.cut().build()
}
