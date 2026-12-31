// Cliente da API do Credix (Laravel + Sanctum).

import type { CarneData } from './carne'
import type { HeldSale } from './held'

export interface Company {
  id: string
  name: string
  legal_name: string
  phone: string | null
  address: string | null
  logo_url: string | null
  pix_online: boolean
  late_charges: boolean
  cash_control: boolean
  /** Até quantas unidades conta como estoque baixo (configurado na loja). */
  low_stock_threshold?: number
  /** Até quantas parcelas a loja vende no crediário (configurado na loja). */
  max_installments?: number
  /** Até quantos dias depois da venda o vendedor marca o 1º vencimento do crediário. */
  first_due_max_days?: number
  /** Comprovante: cupom da térmica ou meia folha A4 na impressora comum. */
  receipt_format?: 'termica' | 'meia_a4'
  /** Modelo do carnê A4 da loja: padrão (4 por folha) ou para capa (5 por folha). */
  carne_a4_format?: 'padrao' | 'capa'
  /** Horário de funcionamento (HH:MM); null sem horário configurado. */
  opening_time?: string | null
  closing_time?: string | null
}

export interface Seller {
  id: string
  name: string
  first_name: string
  initials: string
  role: 'owner' | 'manager' | 'seller' | string | null
  can_manage: boolean
  has_pin: boolean
}

export interface TerminalInfo {
  terminal: { id: string; name: string; lock_minutes: number }
  company: Company
  sellers: Seller[]
}

export interface CashMethod {
  type: string
  label: string
  count: number
  /** null no fechamento às cegas (dinheiro), para quem não pode ver o esperado. */
  total: number | null
}

export interface CashSummary {
  opening: number
  methods: CashMethod[]
  total_in: number | null
  crediario_sold: number
  sangria: number
  suprimento: number
  /** null no fechamento às cegas até o caixa ser fechado. */
  expected_cash: number | null
  blind?: boolean
}

export interface CashMovement {
  id: string
  type: 'sangria' | 'suprimento'
  amount: number
  reason: string | null
  user: string | null
  created_at: string
}

export interface CashSession {
  id: string
  status: 'open' | 'closed'
  /** Esquecido aberto de um dia anterior: precisa fechar antes de vender. */
  stale?: boolean
  /** Depois do fechamento da loja, ainda no caixa do dia: o vendedor escolhe onde lançar. */
  after_hours?: boolean
  business_day?: string
  opened_at: string
  opened_by: string | null
  closed_at: string | null
  closed_by: string | null
  counted_cash: number | null
  difference: number | null
  notes: string | null
  summary: CashSummary
  movements: CashMovement[]
}

export interface CashState {
  enabled: boolean
  can_see_expected?: boolean
  session: CashSession | null
  last_closed: { closed_at: string; counted_cash: number; closed_by: string | null } | null
}

export interface Category {
  id: string
  name: string
  parent_id?: string | null
  /** Departamento da categoria (masculino, feminino…). */
  department?: string | null
  /** "Calças · Feminino": usado quando o nome se repete entre departamentos. */
  label?: string
}

export interface Product {
  id: string
  code: string | number | null
  name: string
  sku: string | null
  price: number
  stock: number | null
  /** Peças fora do estoque por reserva ou condicional em aberto (a peça existe, mas está com um cliente). */
  outside?: Outside
  active: boolean
  /** Produto com grade: a venda precisa dizer qual tamanho/cor. */
  has_variants?: boolean
  variants?: ProductVariant[]
}

export interface ProductVariant {
  id: string
  /** Código de barras da variação: SKU do produto + número (000023-2). */
  code?: string | null
  size: string | null
  color: string | null
  label: string
  stock: number
  outside?: Outside
}

/** Gestão no caixa (gerente e dono). */
export interface OverdueRow {
  customer: { id: string; code: string | number | null; name: string; phone_formatted: string | null }
  overdue: number
  open: number
  installments: number
  max_days: number
  oldest_due: string
  whatsapp_url: string | null
}
export interface OverdueReport {
  summary: { overdue: number; open: number; rate: number; customers: number; installments: number }
  data: OverdueRow[]
}
export interface DaySummary {
  date: string
  sales: { count: number; total: number; avg_ticket: number; previous_total: number }
  by_payment: { payment_type: string; count: number; total: number }[]
  by_seller: { seller_id: string; name: string; count: number; total: number }[]
  received: { count: number; total: number }
}
export interface CommissionReport {
  month: string
  total: number
  data: {
    seller_id: string
    name: string
    cash_count: number
    cash: number
    credit: number
    returned: number
    base: number
    percent: number
    commission: number
  }[]
}
export interface QuickProduct {
  name: string
  price: number
  category_id: string
  stock?: number | null
  variants?: { size: string | null; color: string | null; stock: number }[]
}

export interface Outside {
  reservation: number
  consignment: number
}

/** "1 reservada · 2 em condicional", ou '' se não há nada fora da loja. */
export function outsideLabel(o?: Outside | null): string {
  if (!o) return ''
  return [
    o.reservation ? `${o.reservation} ${o.reservation === 1 ? 'reservada' : 'reservadas'}` : '',
    o.consignment ? `${o.consignment} em condicional` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export interface Customer {
  id: string
  code: string | number | null
  name: string
  cpf_formatted: string | null
  phone_formatted: string | null
  overdue_count?: number
  /** Saldo do vale-troca (troca feita antes, ainda não usada). */
  credit_balance?: number
  /** Ficha de cadastro em meia folha A4 (só na ficha da tela Clientes). */
  half_sheet_url?: string
  // Cadastro completo (lista paginada e ficha da tela Clientes).
  cpf?: string | null
  phone?: string | null
  email?: string | null
  information?: string | null
  primary_address?: {
    street: string | null
    number: string | null
    complement: string | null
    neighborhood: string | null
    city: string | null
    state: string | null
    zip_code: string | null
  } | null
  created_at?: string
}

/** Ficha do cliente na tela Clientes. */
export interface CustomerFile {
  customer: Customer
  stats: { sales_count: number; total_purchases: number; last_purchase: string | null }
  receipts: {
    id: string
    code: string | number
    status: string
    total: number
    methods: string[]
    received_by: string | null
    created_at: string
    print: Receipt
  }[]
}

export interface CustomerAddress {
  zipcode: string | null
  street: string | null
  number: string | null
  complement: string | null
  neighborhood: string | null
  city: string | null
  state: string | null
}

export interface ConsignmentItem {
  id: number
  product_id: string
  product_variant_id: string | null
  name: string
  sku: string | null
  /** Código da etiqueta: o da variação (000023-2) ou o SKU. */
  code?: string | null
  variant_label: string | null
  quantity: number
  /** Preço de hoje: é o que a venda vai cobrar. */
  unit_price: number
}

/** Condicional (o cliente levou para provar em casa) ou reserva (guardada na loja). */
export interface Consignment {
  id: string
  code: number
  status: 'open' | 'closed'
  kind: 'consignment' | 'reservation'
  due_date: string
  overdue: boolean
  notes: string | null
  created_at: string
  seller: string | null
  customer: Customer | null
  pieces: number
  total: number
  items: ConsignmentItem[]
  /** Encerrado: quando, a venda que cobrou as peças e se dá para reabrir (só sem venda). */
  closed_at?: string | null
  sale_code?: number | null
  can_reopen?: boolean
  /** Comprovante em meia folha A4 (link assinado). */
  half_sheet_url?: string
}

/** Mesmos campos do cadastro de cliente do Credix web. */
export interface NewCustomer {
  name: string
  cpf?: string | null
  phone?: string | null
  email?: string | null
  information?: string | null
  address?: CustomerAddress | null
}

export interface Installment {
  id: string
  installment_number: number
  amount: number
  due_date: string
  status: string
  status_label?: string
  paid_amount?: number
  remaining_amount?: number
  is_overdue?: boolean
  days_overdue?: number
  notes?: string | null
}

export interface Sale {
  id: string
  code: string
  status: string
  /** Comprovante em meia folha A4 (link assinado). */
  half_sheet_url?: string
  /** Carnê em folha A4 (link assinado; só no crediário). */
  carne_a4_url?: string | null
  payment_type: string
  /** Pagamento misto: cada forma com o valor. */
  payment_methods?: { payment_type: string; label: string; amount: number }[]
  payment_label?: string
  /** Parte paga com vale-troca. */
  credit_used?: number
  returned_amount?: number
  subtotal: number
  discount: number
  total: number
  created_at?: string
  created_at_formatted: string
  /** Venda de outro dia: a data e o caixa em que entrou (null: não houve caixa naquele dia). */
  backdate?: { date: string; cash_session: { id: string; closed: boolean } | null } | null
  customer: { id: string; name: string; code?: string | number | null; cpf_formatted?: string | null; phone_formatted?: string | null } | null
  seller?: { id: string; name: string; first_name: string } | null
  user?: { id: string; name: string; first_name: string } | null
  total_paid?: number
  remaining_amount?: number
  notes?: string | null
  items?: {
    id?: string
    product_name: string
    variant_label?: string | null
    quantity: number
    returned_quantity?: number
    unit_price: number
    subtotal: number
    is_custom?: boolean
  }[]
  installments?: Installment[]
}

export interface SaleDetail extends Sale {
  terminal: string | null
  can_cancel: boolean
  /** Gerente ou dono pode trocar a forma ou refazer as parcelas; o saldo que seria redistribuído. */
  can_change_payment?: boolean
  change_balance?: number
  can_change_details?: boolean
  public_url: string | null
  whatsapp_message: string | null
  customer_phone: string | null
  receipts: {
    id: string
    code: string | number
    status: string
    total: number
    amount_on_sale: number
    methods: string[]
    received_by: string | null
    created_at: string
    /** Recebimento inteiro, para reimprimir a 2ª via (servidor antigo não manda). */
    print?: Receipt
  }[]
}

/** Troca: total das peças, o que abate do crediário e o que vira vale. */
export interface ExchangePlan {
  total: number
  debt: number
  credit: number
}

export interface SaleFilters {
  date?: string
  search?: string
  payment_type?: string
  status?: string
  this_terminal?: boolean
  /** Histórico do cliente: todas as vendas dele, de qualquer data. */
  customer_id?: string
  /** Troca: vendas dos últimos 90 dias, pelo número, cliente ou código da peça. */
  scope?: 'troca'
  page?: number
}

export interface SaleList {
  data: Sale[]
  summary: { count: number; total: number }
  meta: { current_page: number; last_page: number; total: number }
}

export interface Receipt {
  id: string
  code: string
  status: string
  half_sheet_url?: string
  total: number
  principal: number
  surcharge: number
  surcharge_waived: number
  discount: number
  change: number
  methods: { type: string; amount: number }[]
  public_url: string | null
  whatsapp_message: string | null
  installments: unknown
  created_at: string
}

export interface PixCharge {
  id: string
  origin: string
  status: 'pending' | 'paid' | 'cancelled' | 'expired' | string
  amount: number
  qr_code: string
  qr_code_base64: string
  expires_at: string
  sale_id: string | null
  receipt: Receipt | null
}

export interface OpenInstallment {
  id: string
  sale_id: string
  sale_code: string
  installment_number: number
  is_down_payment: boolean
  due_date: string
  days_late: number
  principal: number
  surcharge: number
}

export interface CreditLimit {
  limit: number | null
  used: number
  available: number | null
}

export interface Receivable {
  customer: { id: string; name: string; phone: string | null }
  permissions: { waive_surcharge: boolean; discount: boolean; adjustment: boolean; reverse: boolean }
  pix_online: boolean
  total_due: number
  /** Limite do crediário (limit null = sem limite); used é o principal em aberto. */
  credit?: CreditLimit
  installments: OpenInstallment[]
  preview: {
    amount: number
    principal: number
    surcharge: number
    waived: number
    rows: { installment_id: string; principal_paid: number; surcharge_paid: number; remaining_after: number; settled: boolean }[]
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public errors: Record<string, string[]> = {},
    public code: string | null = null,
  ) {
    super(message)
  }
}

export interface Credentials {
  token: string | null
  sellerId: string | null
  pin: string | null
  /** Caixa em que o vendedor escolheu lançar depois do fechamento da loja. */
  cashConfirm?: string | null
}

/**
 * Cliente da API do PDV desktop (/api/pdv). O computador entra com o token do
 * terminal; as chamadas de dados levam também o vendedor e o PIN dele.
 */
export class Api {
  constructor(
    private baseUrl: string,
    private creds: () => Credentials,
    private onUnpaired?: () => void,
    private onSellerRejected?: () => void,
    private onNetwork?: (ok: boolean) => void,
    private onCashClosed?: (code: string) => void,
  ) {}

  private url(path: string, query?: Record<string, unknown>): string {
    const u = new URL(`${this.baseUrl.replace(/\/+$/, '')}/api/pdv/${path.replace(/^\/+/, '')}`)
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined || v === null || v === '') continue
      if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(`${k}[]`, String(x)))
      else u.searchParams.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v))
    }
    return u.toString()
  }

  async request<T>(
    method: string,
    path: string,
    opts: { query?: Record<string, unknown>; body?: unknown; seller?: boolean; key?: string } = {},
  ): Promise<T> {
    // Com chave de idempotência é seguro repetir sozinho: o Credix não grava duas vezes.
    const tries = opts.key ? 3 : 1
    for (let i = 1; ; i++) {
      try {
        return await this.send<T>(method, path, opts)
      } catch (e) {
        const retry = e instanceof ApiError && (e.status === 0 || e.code === 'idempotency_in_progress')
        if (!retry || i >= tries) {
          if (opts.key && e instanceof ApiError && e.status === 0) {
            throw new ApiError(
              'Sem conexão: não deu para confirmar se foi gravado. Tente de novo sem mudar nada, que não duplica.',
              0,
            )
          }
          throw e
        }
        await new Promise((r) => setTimeout(r, 1500))
      }
    }
  }

  private async send<T>(
    method: string,
    path: string,
    opts: { query?: Record<string, unknown>; body?: unknown; seller?: boolean; key?: string },
  ): Promise<T> {
    const c = this.creds()
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    if (c.token) headers.Authorization = `Bearer ${c.token}`
    if (opts.seller !== false && c.sellerId && c.pin) {
      headers['X-Pdv-Seller'] = c.sellerId
      headers['X-Pdv-Pin'] = c.pin
    }
    if (opts.key) headers['Idempotency-Key'] = opts.key
    if (c.cashConfirm) headers['X-Pdv-Cash-Confirm'] = c.cashConfirm

    let res: Response
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 30_000)
    try {
      res = await fetch(this.url(path, opts.query), {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: ctrl.signal,
      })
    } catch {
      clearTimeout(timer)
      this.onNetwork?.(false)
      throw new ApiError('Sem conexão com o servidor. Confira a internet e tente de novo.', 0)
    }
    clearTimeout(timer)
    this.onNetwork?.(true)

    const data = await res.json().catch(() => null)
    if (res.ok) return data as T

    const code: string | null = data?.code ?? null
    if (res.status === 401 && code === 'terminal_unpaired') this.onUnpaired?.()
    else if (res.status === 401 && code === 'seller_locked' && opts.seller !== false) this.onSellerRejected?.()
    else if (res.status === 409 && (code === 'cash_closed' || code === 'cash_stale' || code === 'cash_after_hours')) this.onCashClosed?.(code)

    const errors: Record<string, string[]> = data?.errors ?? {}
    const first = Object.values(errors)[0]?.[0]
    const message =
      first ??
      data?.message ??
      (res.status === 403 ? 'Você não tem permissão para isso.' : `Erro no servidor (${res.status}).`)
    throw new ApiError(message, res.status, errors, code)
  }

  // Terminal
  pair(code: string, deviceName: string) {
    return this.request<TerminalInfo & { token: string }>('POST', 'pair', {
      body: { code, device_name: deviceName },
      seller: false,
    })
  }
  terminal() {
    return this.request<TerminalInfo>('GET', 'terminal', { seller: false })
  }
  unlock(sellerId: string, pin: string) {
    return this.request<{ seller: Seller }>('POST', 'unlock', { body: { seller_id: sellerId, pin }, seller: false })
  }
  disconnect(sellerId: string, pin: string) {
    return this.request<{ message: string }>('POST', 'disconnect', { body: { seller_id: sellerId, pin }, seller: false })
  }

  // Caixa
  cash() {
    return this.request<CashState>('GET', 'cash')
  }
  openCash(openingAmount: number) {
    return this.request<{ session: CashSession }>('POST', 'cash/open', { body: { opening_amount: openingAmount } })
  }
  cashMovement(type: 'sangria' | 'suprimento', amount: number, reason: string | null, key?: string) {
    return this.request<{ movement: CashMovement; session: CashSession }>('POST', 'cash/movements', {
      body: { type, amount, reason },
      key,
    })
  }
  closeCash(countedCash: number, notes: string | null) {
    return this.request<{ session: CashSession }>('POST', 'cash/close', { body: { counted_cash: countedCash, notes } })
  }

  // Gestão (gerente e dono)
  overdue() {
    return this.request<OverdueReport>('GET', 'management/overdue')
  }
  daySummary(date: string) {
    return this.request<DaySummary>('GET', 'management/day', { query: { date } })
  }
  commissions(month: string) {
    return this.request<CommissionReport>('GET', 'management/commissions', { query: { month } })
  }
  quickProduct(body: QuickProduct, key: string) {
    return this.request<{ data: Product }>('POST', 'management/products', { body, key })
  }
  setProductPrice(id: string, price: number) {
    return this.request<{ data: Product }>('POST', `management/products/${id}/price`, { body: { price } })
  }
  setProductStock(id: string, stock: number, variantId: string | null, key: string) {
    return this.request<{ data: Product }>('POST', `management/products/${id}/stock`, { body: { stock, variant_id: variantId }, key })
  }
  labelSheet(items: Record<string, number>, variants: Record<string, number>) {
    return this.request<{ url: string }>('POST', 'management/labels', { body: { items, variants } })
  }

  // Catálogo
  categories() {
    return this.request<{ data: Category[] }>('GET', 'categories')
  }
  products(search: string, perPage = 12, categoryId?: string | null) {
    return this.request<{ data: Product[] }>('GET', 'products', {
      query: { search, per_page: perPage, category_id: categoryId ?? undefined },
    })
  }
  productBySku(code: string) {
    // Código da variação (000023-2): matched_variant_id já diz o tamanho/cor;
    // variant_missing: a variação foi apagada, o caixa escolhe no seletor.
    return this.request<{ data: Product; matched_variant_id?: string | null; variant_missing?: boolean }>(
      'GET',
      `products/sku/${encodeURIComponent(code)}`,
    )
  }

  // Clientes
  customers(search: string) {
    return this.request<{ data: Customer[] }>('GET', 'customers', { query: { search } })
  }
  createCustomer(body: NewCustomer, key?: string) {
    return this.request<Customer>('POST', 'customers', { body, key })
  }
  /** Tela Clientes: a lista inteira, por página. */
  customerList(search: string, page: number) {
    return this.request<{ data: Customer[]; meta?: { last_page: number; total: number } }>('GET', 'customers', {
      query: { search: search || undefined, page },
    })
  }
  customer(id: string) {
    return this.request<CustomerFile>('GET', `customers/${id}`)
  }
  updateCustomer(id: string, body: NewCustomer) {
    return this.request<Customer>('PATCH', `customers/${id}`, { body })
  }

  // Condicional: as peças saem do estoque até o cliente voltar.
  // Vendas em espera (no servidor: valem para todos os caixas e para o painel)
  heldSales() {
    return this.request<{ data: HeldSale[] }>('GET', 'held-sales')
  }
  holdSale(body: Record<string, unknown>, key?: string) {
    return this.request<HeldSale>('POST', 'held-sales', { body, key })
  }
  dropHeldSale(id: string) {
    return this.request<{ ok: boolean }>('DELETE', `held-sales/${id}`)
  }

  consignments() {
    return this.request<{ data: Consignment[] }>('GET', 'consignments')
  }
  createConsignment(body: Record<string, unknown>, key?: string) {
    return this.request<Consignment>('POST', 'consignments', { body, key })
  }
  /** O cliente devolveu tudo: as peças voltam ao estoque. */
  returnConsignment(id: string, key?: string) {
    return this.request<Consignment>('POST', `consignments/${id}/return`, { body: {}, key })
  }
  /** Os últimos encerrados, para reabrir o que fechou por engano. */
  closedConsignments() {
    return this.request<{ data: Consignment[] }>('GET', 'consignments', { query: { status: 'closed' } })
  }
  /** Encerrado por engano: as peças saem do estoque de novo, com prazo novo. */
  reopenConsignment(id: string, dueDate: string, key?: string) {
    return this.request<Consignment>('POST', `consignments/${id}/reopen`, { body: { due_date: dueDate }, key })
  }

  // Vendas
  createSale(body: Record<string, unknown>, key?: string) {
    return this.request<Sale & { pix: PixCharge | null }>('POST', 'sales', { body, key })
  }
  sale(id: string) {
    return this.request<SaleDetail>('GET', `sales/${id}`)
  }
  /** Carnê da LX-300: layout e uma folha por parcela em aberto. */
  carne(id: string) {
    return this.request<CarneData>('GET', `sales/${id}/carne`)
  }
  /** Só o layout do carnê (página de teste de alinhamento). */
  carneLayout() {
    return this.request<CarneData>('GET', 'carne/layout')
  }
  /** Troca a forma de pagamento ou refaz as parcelas do saldo em aberto. */
  changeSalePayment(id: string, body: Record<string, unknown>, key?: string) {
    return this.request<SaleDetail>('POST', `sales/${id}/payment`, { body, key })
  }
  changeSaleDetails(id: string, body: { seller_id?: string; date?: string }) {
    return this.request<SaleDetail>('POST', `sales/${id}/details`, { body })
  }
  cancelSale(id: string, reason: string, key?: string) {
    return this.request<SaleDetail>('POST', `sales/${id}/cancel`, { body: { reason }, key })
  }
  sales(filters: SaleFilters) {
    return this.request<SaleList>('GET', 'sales', { query: { ...filters } })
  }

  // Troca no caixa: as peças voltam e o valor vira vale-troca do cliente.
  exchangePreview(saleId: string, quantities: Record<string, number>) {
    return this.request<ExchangePlan>('POST', `sales/${saleId}/exchange/preview`, { body: { quantities } })
  }
  exchange(saleId: string, body: { quantities: Record<string, number>; customer_id?: string | null; reason?: string | null }, key?: string) {
    return this.request<ExchangePlan & { return_id: string; customer: Customer | null }>('POST', `sales/${saleId}/exchange`, { body, key })
  }

  // Recebimento
  receivable(customerId: string, query: { amount?: number; installment_ids?: string[]; waive_surcharge?: boolean } = {}) {
    return this.request<Receivable>('GET', `customers/${customerId}/receivable`, { query })
  }
  receive(body: Record<string, unknown>, key?: string) {
    return this.request<Receipt>('POST', 'receipts', { body, key })
  }

  // Pix online
  createPix(body: Record<string, unknown>, key?: string) {
    return this.request<PixCharge>('POST', 'pix-charges', { body, key })
  }
  pix(id: string) {
    return this.request<PixCharge>('GET', `pix-charges/${id}`)
  }
  cancelPix(id: string) {
    return this.request<PixCharge>('POST', `pix-charges/${id}/cancel`)
  }
}
