// Impressão com as configurações do terminal; nunca derruba a venda se falhar.
import type { CashMovement, CashSession, Consignment, Customer, Receipt, Sale } from './api'
import { carneBytes, carneTestBytes, type CarneAdjust } from './carne'
import { Ticket } from './escpos'
import {
  cashCloseTicket,
  consignmentTicket,
  movementTicket,
  openInBrowser,
  printerReady,
  receiptTicket,
  saleTicket,
  sendToPrinter,
  sendToSystemPrinter,
} from './printer'
import { session } from './session.svelte'
import { carneA4Link, type Settings } from './settings'

export interface PrintResult {
  ok: boolean
  message?: string
}

const base = () => ({
  company: session.company?.name ?? 'Credix',
  operator: session.seller?.name ?? '',
  address: session.company?.address,
  phone: session.company?.phone,
})

/** Cupom em meia folha A4, pelo navegador: escolhido neste caixa (F12) ou, no padrão, pela loja no web. */
export const halfSheet = (s: Settings = session.settings): boolean =>
  s.receiptFormat === 'meia_a4' || (s.receiptFormat === 'loja' && session.company?.receipt_format === 'meia_a4')

/** Dá para imprimir o comprovante da venda/recebimento (térmica configurada ou meia folha). */
export const canPrintReceipt = (s: Settings): boolean => halfSheet(s) || printerReady(s)

/** Dá para imprimir o carnê neste caixa. */
export const canPrintCarne = (s: Settings): boolean => s.carneFormat === 'a4' || (s.carneFormat === 'lx300' && !!s.carnePrinter)

async function openHalfSheet(url: string | undefined, what = 'O comprovante em meia folha'): Promise<PrintResult> {
  if (!url) return { ok: false, message: `${what}: o servidor ainda não manda o link. Atualize o Credix.` }
  try {
    await openInBrowser(url + (url.includes('?') ? '&' : '?') + 'auto=1')
    return { ok: true, message: `${what} abriu no navegador para imprimir (folha A4).` }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

export async function printSale(sale: Sale, opts: { cashTendered?: number; drawer?: boolean } = {}): Promise<PrintResult> {
  const s = session.settings
  if (halfSheet()) return openHalfSheet(sale.half_sheet_url)
  if (!printerReady(s)) return { ok: false, message: 'Nenhuma impressora configurada.' }
  try {
    await sendToPrinter(s, saleTicket(s, sale, { ...base(), cashTendered: opts.cashTendered }, !!opts.drawer && s.openDrawer))
    return { ok: true }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

/** secondCopy: reimpressão pela consulta de vendas; sai marcada como 2ª via e não abre a gaveta. */
export async function printReceipt(r: Receipt, customer: string, drawer = false, secondCopy = false): Promise<PrintResult> {
  const s = session.settings
  if (halfSheet()) {
    const url = secondCopy && r.half_sheet_url ? r.half_sheet_url + (r.half_sheet_url.includes('?') ? '&' : '?') + 'via=2' : r.half_sheet_url
    return openHalfSheet(url, secondCopy ? 'A 2ª via do recibo' : undefined)
  }
  if (!printerReady(s)) return { ok: false, message: 'Nenhuma impressora configurada.' }
  try {
    const extra = { ...base(), customer, secondCopy: secondCopy ? new Date() : undefined }
    await sendToPrinter(s, receiptTicket(s, r, extra, !secondCopy && drawer && s.openDrawer))
    return { ok: true, message: secondCopy ? `2ª via do recibo #${r.code} impressa.` : undefined }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

/** Comprovante do condicional ou da reserva, para a cliente assinar. */
export async function printConsignment(c: Consignment): Promise<PrintResult> {
  const s = session.settings
  if (halfSheet()) return openHalfSheet(c.half_sheet_url, 'O comprovante do condicional')
  if (!printerReady(s)) return { ok: false, message: 'Nenhuma impressora configurada.' }
  try {
    await sendToPrinter(s, consignmentTicket(s, c, base()))
    return { ok: true }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

/** Ficha de cadastro do cliente: sempre em folha A4, com qualquer impressora. */
export function printCustomerFile(c: Customer): Promise<PrintResult> {
  return openHalfSheet(c.half_sheet_url, 'A ficha do cliente')
}

/** Sem impressão automática: entrou dinheiro, abre só a gaveta (sem cupom). */
export async function kickDrawer(): Promise<void> {
  const s = session.settings
  if (!s.openDrawer || !printerReady(s)) return
  try {
    await sendToPrinter(s, new Ticket(s.paperColumns).drawer().build())
  } catch {
    // A gaveta não abrir não pode atrapalhar a venda.
  }
}

const cashStore = () => ({ ...base(), terminal: session.info?.terminal.name ?? '' })

export async function printCashClose(c: CashSession): Promise<PrintResult> {
  const s = session.settings
  if (!printerReady(s)) return { ok: false, message: 'Nenhuma impressora configurada.' }
  try {
    await sendToPrinter(s, cashCloseTicket(s, c, cashStore()))
    return { ok: true }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

export async function printMovement(m: CashMovement): Promise<PrintResult> {
  const s = session.settings
  if (!printerReady(s)) return { ok: false, message: 'Nenhuma impressora configurada.' }
  try {
    await sendToPrinter(s, movementTicket(s, m, cashStore(), s.openDrawer))
    return { ok: true }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

// Carnê na matricial (LX-300), com o ajuste fino deste computador.
const carneAdjust = (s: Settings): CarneAdjust => ({ dx: s.carneDx, dy: s.carneDy, bold: s.carneBold })

/** Imprime o carnê das parcelas em aberto da venda: folha A4 no navegador ou na matricial. */
export async function printCarne(sale: Pick<Sale, 'id' | 'carne_a4_url'>): Promise<PrintResult> {
  const s = session.settings
  if (s.carneFormat === 'a4') {
    return openHalfSheet(sale.carne_a4_url ? carneA4Link(sale.carne_a4_url, s.carneA4Model) : undefined, 'O carnê')
  }
  if (s.carneFormat !== 'lx300' || !s.carnePrinter) return { ok: false, message: 'Escolha o tipo de carnê em Configurações (F12).' }
  const saleId = sale.id
  try {
    const data = await session.api.carne(saleId)
    if (!data.sheets.length) return { ok: false, message: 'Esta venda não tem parcelas em aberto para o carnê.' }
    await sendToSystemPrinter(s.carnePrinter, carneBytes(data, carneAdjust(s)))
    return { ok: true, message: `${data.sheets.length} ${data.sheets.length === 1 ? 'folha' : 'folhas'} de carnê enviada(s).` }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}

/** Página de teste de alinhamento, com as configurações informadas (ainda não salvas). */
export async function printCarneTest(s: Settings): Promise<PrintResult> {
  try {
    const data = await session.api.carneLayout()
    await sendToSystemPrinter(s.carnePrinter, carneTestBytes(data, carneAdjust(s)))
    return { ok: true }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message ?? e) }
  }
}
