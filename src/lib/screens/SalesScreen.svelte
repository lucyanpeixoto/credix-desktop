<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import type { Customer, Sale, SaleDetail, SaleFilters } from '../api'
  import { Attempt } from '../attempt'
  import Modal from '../components/Modal.svelte'
  import { modalStack } from '../components/modalStack'
  import { splitInstallments } from '../cart'
  import { dueDateIso, fmt, fmtDate, PAYMENT_LABELS, round2, todayIso } from '../money'
  import { canPrintCarne, canPrintReceipt, printCarne, printReceipt, printSale, type PrintResult } from '../print'
  import { session } from '../session.svelte'
  import Icon from '../ui/Icon.svelte'

  let {
    active,
    onreceive,
    find = null,
    onfound,
    oncustomer,
  }: {
    active: boolean
    onreceive?: (s: Sale) => void
    /** Veio de "Abrir em Vendas" na ficha do cliente: busca essa venda pelo número. */
    find?: string | null
    onfound?: () => void
    /** "Ver ficha": abre o cliente da venda na tela Clientes. */
    oncustomer?: (c: Customer) => void
  } = $props()

  const STATUS: Record<string, { label: string; cls: string }> = {
    completed: { label: 'Paga', cls: 'ok' },
    pending: { label: 'Em aberto', cls: 'soon' },
    cancelled: { label: 'Cancelada', cls: 'late' },
  }
  const INST: Record<string, string> = { paid: 'Paga', pending: 'Aberta', partial: 'Parcial', overdue: 'Atrasada', cancelled: 'Cancelada' }

  let searchEl = $state<HTMLInputElement>()
  let date = $state(todayIso())
  let search = $state('')
  let paymentType = $state('')
  let status = $state('')
  let thisTerminal = $state(false)
  let page = $state(1)

  let list = $state<Sale[]>([])
  let summary = $state({ count: 0, total: 0 })
  let lastPage = $state(1)
  let loading = $state(false)
  let error = $state('')
  let hl = $state(0)

  let detail = $state<SaleDetail | null>(null)
  let loadingDetail = $state(false)
  let detailError = $state('')
  let print = $state<PrintResult | null>(null)

  // Cancelamento
  const REASONS = ['Cliente desistiu', 'Lançada errada', 'Troca de forma de pagamento', 'Venda duplicada']
  let canceling = $state(false)
  let reason = $state('')
  let cancelBusy = $state(false)
  let cancelError = $state('')
  let cancelled = $state<string | null>(null)
  const cancelAttempt = new Attempt()

  let timer: ReturnType<typeof setTimeout> | undefined
  let seq = 0
  let dseq = 0
  let wasActive = false

  onMount(load)

  // Ao voltar para a aba, atualiza a lista (pode ter venda nova).
  $effect(() => {
    if (active && !wasActive) {
      load()
      tick().then(() => searchEl?.focus())
    }
    wasActive = active
  })

  function filters(): SaleFilters {
    return {
      date,
      search: search.trim() || undefined,
      payment_type: paymentType || undefined,
      status: status || undefined,
      this_terminal: thisTerminal || undefined,
      page,
    }
  }

  async function load() {
    const mine = ++seq
    loading = true
    error = ''
    try {
      const res = await session.api.sales(filters())
      if (mine !== seq) return
      list = res.data
      summary = res.summary
      lastPage = res.meta?.last_page ?? 1
      hl = 0
      if (list.length === 1 || (detail && !list.some((s) => s.id === detail!.id))) open(list[0])
    } catch (e) {
      if (mine === seq) error = (e as Error).message
    } finally {
      if (mine === seq) loading = false
    }
  }

  function refilter() {
    page = 1
    load()
  }

  /** "Ver ficha", no detalhe da venda. */
  function openCustomer() {
    const c = detail?.customer
    if (c) oncustomer?.({ id: c.id, name: c.name, code: c.code ?? null, cpf_formatted: c.cpf_formatted ?? null, phone_formatted: c.phone_formatted ?? null })
  }

  $effect(() => {
    const code = find
    if (!code) return
    untrack(() => {
      onfound?.()
      // Pelo número a busca vale para qualquer data, e os filtros poderiam esconder a venda.
      search = `#${code}`
      paymentType = ''
      status = ''
      thisTerminal = false
      detail = null
      refilter()
    })
  })

  function onSearch() {
    clearTimeout(timer)
    timer = setTimeout(refilter, 300)
  }

  async function open(s: Sale | undefined) {
    print = null
    cancelled = null
    changed = false
    edited = false
    menuOpen = false
    if (!s) {
      detail = null
      return
    }
    const mine = ++dseq
    loadingDetail = true
    detailError = ''
    try {
      const d = await session.api.sale(s.id)
      if (mine === dseq) detail = d
    } catch (e) {
      if (mine === dseq) detailError = (e as Error).message
    } finally {
      if (mine === dseq) loadingDetail = false
    }
  }

  function openCancel() {
    menuOpen = false
    reason = ''
    cancelError = ''
    canceling = true
  }

  async function confirmCancel(e?: SubmitEvent) {
    e?.preventDefault()
    if (!detail || cancelBusy || reason.trim().length < 3) return
    cancelBusy = true
    cancelError = ''
    try {
      const why = reason.trim()
      const d = await session.api.cancelSale(detail.id, why, cancelAttempt.keyFor([detail.id, why]))
      cancelAttempt.reset()
      detail = d
      canceling = false
      cancelled = refundHint(d)
      load()
      session.loadCash()
    } catch (err) {
      cancelError = (err as Error).message
    } finally {
      cancelBusy = false
    }
  }

  // Alterar pagamento (gerente ou dono): troca a forma ou refaz as parcelas do saldo.
  const CHANGE_TYPES = ['dinheiro', 'pix', 'debito', 'credito', 'crediario']
  const CHANGE_INTERVALS: [number, string][] = [
    [30, 'Mensal'],
    [15, 'Quinzenal'],
    [7, 'Semanal'],
  ]
  let changing = $state(false)
  let changeType = $state('crediario')
  let changeCount = $state(1)
  let changeDays = $state(30)
  let changeFirstDue = $state('')
  let changeReason = $state('')
  let changeBusy = $state(false)
  let changeError = $state('')
  let changed = $state(false)
  const changeAttempt = new Attempt()

  const maxCount = $derived(session.company?.max_installments ?? 6)
  const changeBalance = $derived(detail?.change_balance ?? 0)
  /** Já recebeu algo no crediário: o saldo se quita no Receber, não vira à vista. */
  const changeReceived = $derived(
    !!detail && detail.payment_type === 'crediario' && (detail.installments ?? []).some((i) => i.status === 'paid' || i.status === 'partial'),
  )
  const changeTypes = $derived(
    CHANGE_TYPES.filter((t) =>
      t === 'crediario' ? !!detail?.customer : t !== detail?.payment_type && !changeReceived,
    ),
  )
  const changePlan = $derived(
    changeType === 'crediario'
      ? splitInstallments(changeBalance, Math.max(1, Math.min(maxCount, changeCount))).map((amount, i, all) => ({
          label: `${i + 1}/${all.length}`,
          due: changeFirstDue ? dueDateIso(changeFirstDue, changeDays, i) : '',
          amount,
        }))
      : [],
  )
  const changeProblem = $derived.by(() => {
    if (changeType === 'crediario' && (!changeFirstDue || changeFirstDue < todayIso())) return 'O 1º vencimento não pode ser no passado.'
    if (changeReason.trim().length < 10) return 'Diga o motivo (mín. 10 letras).'
    return ''
  })

  // Trocar vendedor e data da venda (gerente ou dono).
  let editing = $state(false)
  let editSeller = $state('')
  let editDate = $state('')
  let editBusy = $state(false)
  let editError = $state('')
  let edited = $state(false)
  const editSellers = $derived(
    [...(session.info?.sellers ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
  )

  function openEdit() {
    if (!detail) return
    menuOpen = false
    editSeller = detail.seller?.id ?? ''
    editDate = (detail.created_at ?? todayIso()).slice(0, 10)
    editError = ''
    editing = true
  }

  async function confirmEdit(e: Event) {
    e.preventDefault()
    if (!detail || editBusy || !editDate || editDate > todayIso()) return
    editBusy = true
    editError = ''
    try {
      detail = await session.api.changeSaleDetails(detail.id, { seller_id: editSeller || undefined, date: editDate })
      editing = false
      edited = true
      load()
    } catch (err) {
      editError = (err as Error).message
    } finally {
      editBusy = false
    }
  }

  function openChange() {
    if (!detail) return
    menuOpen = false
    const open = (detail.installments ?? []).filter((i) => i.status !== 'paid' && i.status !== 'cancelled').length
    changeType = detail.payment_type === 'crediario' ? 'crediario' : (changeTypes[0] ?? 'crediario')
    changeCount = Math.max(1, Math.min(maxCount, open || 1))
    changeDays = 30
    changeFirstDue = dueDateIso(todayIso(), 30, 1)
    changeReason = ''
    changeError = ''
    changing = true
  }

  function setChangeDays(d: number) {
    changeDays = d
    changeFirstDue = dueDateIso(todayIso(), d, 1)
  }

  async function confirmChange(e?: SubmitEvent) {
    e?.preventDefault()
    if (!detail || changeBusy || changeProblem) return
    changeBusy = true
    changeError = ''
    const body =
      changeType === 'crediario'
        ? { payment_type: changeType, installment_count: changeCount, days_between_installments: changeDays, first_due_date: changeFirstDue, reason: changeReason.trim() }
        : { payment_type: changeType, reason: changeReason.trim() }
    try {
      detail = await session.api.changeSalePayment(detail.id, body, changeAttempt.keyFor([detail.id, body]))
      changeAttempt.reset()
      changing = false
      changed = true
      load()
      session.loadCash()
    } catch (err) {
      changeError = (err as Error).message
    } finally {
      changeBusy = false
    }
  }

  /** O que fazer com o dinheiro depois de cancelar. */
  function refundHint(d: SaleDetail): string {
    const paid = d.payment_type === 'crediario' ? 0 : d.total
    if (!paid) return 'Venda cancelada. O estoque voltou.'
    const how: Record<string, string> = {
      dinheiro: `Devolva ${fmt(paid)} em dinheiro ao cliente.`,
      pix: `Devolva ${fmt(paid)} por Pix ao cliente.`,
      pix_online: `O Pix de ${fmt(paid)} precisa ser devolvido pelo Mercado Pago.`,
      debito: `Estorne ${fmt(paid)} na maquininha (débito).`,
      credito: `Estorne ${fmt(paid)} na maquininha (crédito).`,
    }
    return `Venda cancelada e estoque devolvido. ${how[d.payment_type] ?? ''}`.trim()
  }

  async function reprint() {
    if (detail) print = await printSale(detail)
  }

  /** 2ª via do recibo de um recebimento da venda (marcada, sem abrir a gaveta). */
  let copying = $state<string | null>(null)
  async function reprintReceipt(r: SaleDetail['receipts'][number]) {
    if (!detail || !r.print || copying) return
    copying = r.id
    print = await printReceipt(r.print, detail.customer?.name ?? 'Consumidor', false, true)
    copying = null
  }

  // Carnê na matricial: só no crediário, com as parcelas em aberto.
  let printingCarne = $state(false)
  const canCarne = $derived(
    !!detail && detail.payment_type === 'crediario' && detail.status !== 'cancelled'
      && (detail.installments ?? []).some((i) => i.status !== 'paid' && i.status !== 'cancelled'),
  )
  async function carne() {
    if (!detail || printingCarne) return
    printingCarne = true
    print = await printCarne(detail)
    printingCarne = false
  }

  // Menu de ações da venda (⋯ ao lado da situação), na mesma lógica do web.
  let menuOpen = $state(false)
  let menuEl = $state<HTMLElement>()
  const canReceive = $derived(
    !!detail && !!onreceive && !!detail.customer && detail.status !== 'cancelled' && (detail.remaining_amount ?? 0) > 0,
  )
  const hasMenu = $derived(!!detail && (canReceive || detail.can_cancel || !!detail.can_change_payment || !!detail.can_change_details))

  function receive() {
    menuOpen = false
    if (detail && canReceive) onreceive?.(detail)
  }

  function closeMenu(e: PointerEvent) {
    if (menuOpen && menuEl && !menuEl.contains(e.target as Node)) menuOpen = false
  }

  function keydown(e: KeyboardEvent) {
    if (!active || modalStack.open) return
    const target = e.target as HTMLElement
    if (menuOpen && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      menuOpen = false
      return
    }
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault()
      hl = Math.min(hl + 1, list.length - 1)
      open(list[hl])
    } else if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault()
      hl = Math.max(hl - 1, 0)
      open(list[hl])
    } else if (e.key === 'F3') {
      e.preventDefault()
      searchEl?.focus()
    } else if (e.key.toLowerCase() === 'p' && detail && target?.tagName !== 'INPUT') {
      e.preventDefault()
      reprint()
    }
  }

  // Navegação por dia (‹ data ›); o calendário nativo abre ao clicar na data.
  let dateEl = $state<HTMLInputElement>()

  function shiftDay(delta: number) {
    const [y, m, d] = date.split('-').map(Number)
    const next = new Date(y, m - 1, d + delta)
    const p = (n: number) => String(n).padStart(2, '0')
    const iso = `${next.getFullYear()}-${p(next.getMonth() + 1)}-${p(next.getDate())}`
    if (iso > todayIso()) return
    date = iso
    refilter()
  }

  function goToday() {
    date = todayIso()
    refilter()
  }

  // No WebKit do macOS o calendário só fecha quando o campo perde o foco; como
  // o campo fica escondido, clicar fora não fechava. Fecha à mão: tira o foco
  // e recria o campo (recriar fecha o calendário em qualquer caso).
  let pickerOpen = false
  let pickerKey = $state(0)

  function pickDate() {
    pickerOpen = true
    dateEl?.focus()
    try {
      dateEl?.showPicker()
    } catch {
      // Sem showPicker: fica o foco no campo.
    }
  }

  function closePicker(e: PointerEvent) {
    if (!pickerOpen || e.target === dateEl) return
    pickerOpen = false
    dateEl?.blur()
    pickerKey++
  }

  function onDateChange() {
    pickerOpen = false
    refilter()
  }

  const dayLabel = $derived.by(() => {
    if (date === todayIso()) return 'Hoje'
    const [y, m, d] = date.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    if (dt.toDateString() === yesterday.toDateString()) return 'Ontem'
    return dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
  })

  const time = (s: Sale) => s.created_at_formatted.split(' ')[1] ?? s.created_at_formatted
  const isToday = $derived(date === todayIso())
</script>

<svelte:window onkeydown={keydown} onpointerdowncapture={closePicker} onpointerdown={closeMenu} />

<div class="screen">
  <section class="listcol">
    <div class="filters">
      <label class="search">
        <span class="lens"><Icon name="search" size={18} /></span>
        <input
          bind:this={searchEl}
          bind:value={search}
          oninput={onSearch}
          placeholder="Número da venda ou nome do cliente"
          aria-label="Buscar venda"
        />
        <kbd>F3</kbd>
      </label>
      <div class="row wrap">
        <div class="day">
          <button class="nav" onclick={() => shiftDay(-1)} aria-label="Dia anterior">‹</button>
          <button class="label" onclick={pickDate} title="Escolher a data">
            <Icon name="calendar" size={15} /> {dayLabel}
          </button>
          <button class="nav" onclick={() => shiftDay(1)} disabled={isToday} aria-label="Próximo dia">›</button>
          {#if !isToday}<button class="today" onclick={goToday}>Hoje</button>{/if}
          {#key pickerKey}
            <input bind:this={dateEl} class="native" type="date" bind:value={date} max={todayIso()} onchange={onDateChange} tabindex="-1" aria-hidden="true" />
          {/key}
        </div>
        <select bind:value={paymentType} onchange={refilter} aria-label="Forma de pagamento">
          <option value="">Todas as formas</option>
          {#each Object.entries(PAYMENT_LABELS).filter(([k]) => !['ajuste', 'desconto'].includes(k)) as [k, v] (k)}
            <option value={k}>{v}</option>
          {/each}
        </select>
        <select bind:value={status} onchange={refilter} aria-label="Situação">
          <option value="">Todas</option>
          <option value="completed">Pagas</option>
          <option value="pending">Em aberto</option>
          <option value="cancelled">Canceladas</option>
        </select>
        <label class="check"><input type="checkbox" bind:checked={thisTerminal} onchange={refilter} /> Só deste caixa</label>
      </div>
    </div>

    <div class="sum">
      <span>{isToday ? 'Hoje' : fmtDate(date)} · {summary.count} {summary.count === 1 ? 'venda' : 'vendas'}</span>
      <strong>{fmt(summary.total)}</strong>
    </div>

    <div class="list">
      {#if error}
        <div class="alert">{error}</div>
      {/if}
      {#each list as s, i (s.id)}
        <button class="item" class:on={detail?.id === s.id} class:cancel={s.status === 'cancelled'} onclick={() => ((hl = i), open(s))}>
          <span class="code">#{s.code}</span>
          <span class="mid">
            <strong>{s.customer?.name ?? 'Consumidor'}</strong>
            <span>{time(s)} · {PAYMENT_LABELS[s.payment_type] ?? s.payment_type}{#if s.seller} · {s.seller.first_name}{/if}</span>
          </span>
          <span class="right">
            <strong>{fmt(s.total)}</strong>
            <span class="badge {STATUS[s.status]?.cls ?? ''}">{STATUS[s.status]?.label ?? s.status}</span>
          </span>
        </button>
      {:else}
        <p class="muted empty">{loading ? 'Carregando vendas…' : 'Nenhuma venda encontrada.'}</p>
      {/each}
    </div>

    {#if lastPage > 1}
      <div class="pager">
        <button disabled={page <= 1} onclick={() => ((page -= 1), load())}>Anterior</button>
        <span class="muted small">Página {page} de {lastPage}</span>
        <button disabled={page >= lastPage} onclick={() => ((page += 1), load())}>Próxima</button>
      </div>
    {/if}
  </section>

  <aside class="detail">
    {#if detailError}
      <div class="alert">{detailError}</div>
    {:else if !detail}
      <div class="none">
        <Icon name="search" size={28} />
        <strong>{loadingDetail ? 'Abrindo…' : 'Escolha uma venda'}</strong>
        <span class="muted">Use ↑ ↓ para passar pelas vendas.</span>
      </div>
    {:else}
      {@const d = detail}
      <div class="dhead">
        <div>
          <h2>Venda #{d.code}</h2>
          <span class="muted small">{d.created_at_formatted}{#if d.terminal} · {d.terminal}{/if}</span>
        </div>
        <div class="status">
          <span class="badge {STATUS[d.status]?.cls ?? ''}">{STATUS[d.status]?.label ?? d.status}</span>
          {#if hasMenu}
            <div class="menu" bind:this={menuEl}>
              <button class="more" class:on={menuOpen} onclick={() => (menuOpen = !menuOpen)} aria-label="Ações da venda" aria-haspopup="menu" aria-expanded={menuOpen}>
                <Icon name="dots" size={20} />
              </button>
              {#if menuOpen}
                <div class="pop" role="menu">
                  {#if canReceive}
                    <button role="menuitem" onclick={receive}><Icon name="cash" size={16} /> Receber</button>
                  {/if}
                  {#if d.can_change_payment}
                    <button role="menuitem" onclick={openChange}><Icon name="cash" size={16} /> Alterar pagamento</button>
                  {/if}
                  {#if d.can_change_details}
                    <button role="menuitem" onclick={openEdit}><Icon name="user" size={16} /> Alterar vendedor/data</button>
                  {/if}
                  {#if d.can_cancel}
                    <button role="menuitem" class="danger" onclick={openCancel}><Icon name="x" size={16} /> Cancelar venda</button>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <div class="scroll">
        <div class="block grid2">
          <div><span class="lbl">Cliente</span><strong>{d.customer?.name ?? 'Consumidor'}</strong>
            {#if d.customer?.cpf_formatted || d.customer?.phone_formatted}<span class="muted small">{[d.customer?.cpf_formatted, d.customer?.phone_formatted].filter(Boolean).join(' · ')}</span>{/if}
            {#if d.customer && oncustomer}<button class="ghost link" onclick={openCustomer} title="Cadastro, parcelas e todas as vendas deste cliente">Ver ficha</button>{/if}
          </div>
          <div><span class="lbl">Vendedor</span><strong>{d.seller?.name ?? d.user?.name ?? '—'}</strong></div>
          <div><span class="lbl">Pagamento</span><strong>{d.payment_label ?? PAYMENT_LABELS[d.payment_type] ?? d.payment_type}{#if d.credit_used} · vale-troca {fmt(d.credit_used)}{/if}</strong></div>
          {#if d.payment_type === 'crediario'}
            <div><span class="lbl">Falta pagar</span><strong class:red={(d.remaining_amount ?? 0) > 0}>{fmt(d.remaining_amount)}</strong></div>
          {/if}
        </div>

        <div class="block">
          <span class="lbl">Itens</span>
          {#each d.items ?? [] as it, i (i)}
            <div class="line">
              <span>{it.quantity}× {it.product_name}{#if it.is_custom} <span class="badge">avulso</span>{/if}</span>
              <span class="num">{fmt(it.subtotal)}</span>
            </div>
          {/each}
          {#if d.discount > 0}
            <div class="line muted"><span>Subtotal</span><span class="num">{fmt(d.subtotal)}</span></div>
            <div class="line muted"><span>Desconto</span><span class="num">− {fmt(d.discount)}</span></div>
          {/if}
          <div class="line total"><span>Total</span><span class="num">{fmt(d.total)}</span></div>
        </div>

        {#if d.installments?.length}
          <div class="block">
            <span class="lbl">Parcelas</span>
            {#each d.installments as p (p.id)}
              <div class="line">
                <span>{p.notes === 'Entrada' ? 'Entrada' : `${p.installment_number}ª`} · {fmtDate(p.due_date)}</span>
                <span class="row gap">
                  <span class="badge {p.status === 'paid' ? 'ok' : p.is_overdue ? 'late' : ''}">{p.is_overdue && p.status !== 'paid' ? `${p.days_overdue}d atraso` : (INST[p.status] ?? p.status)}</span>
                  <span class="num">{fmt(p.amount)}</span>
                </span>
              </div>
            {/each}
          </div>
        {/if}

        {#if d.receipts?.length}
          <div class="block">
            <span class="lbl">Recebimentos</span>
            {#each d.receipts as r (r.id)}
              <div class="line">
                <span>
                  #{r.code} · {new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                  <span class="muted small">{r.methods.join(', ')}{#if r.received_by} · {r.received_by}{/if}{#if r.status === 'reversed'} · estornado{/if}</span>
                </span>
                <span class="row gap">
                  <span class="num" class:strike={r.status === 'reversed'}>{fmt(r.amount_on_sale)}</span>
                  {#if r.print && r.status !== 'reversed'}
                    <button
                      class="icon copy"
                      onclick={() => reprintReceipt(r)}
                      disabled={!!copying || !canPrintReceipt(session.settings)}
                      aria-label="Imprimir 2ª via do recibo #{r.code}"
                      title={canPrintReceipt(session.settings) ? 'Imprimir 2ª via do recibo' : 'Nenhuma impressora configurada (F12)'}
                    ><Icon name="printer" size={15} /></button>
                  {/if}
                </span>
              </div>
            {/each}
          </div>
        {/if}

        {#if d.notes}
          <div class="block"><span class="lbl">Observação</span><p>{d.notes}</p></div>
        {/if}

        {#if print}<div class="alert" class:ok={print.ok}>{print.ok ? (print.message ?? 'Comprovante impresso.') : `Não imprimiu: ${print.message}`}</div>{/if}
        {#if cancelled}<div class="alert warn">{cancelled}</div>{/if}
        {#if changed}<div class="alert ok">Pagamento alterado. O que já foi recebido ficou como estava.</div>{/if}
        {#if edited}<div class="alert ok">Venda alterada.</div>{/if}
      </div>

      <div class="actions">
        {#if canCarne}
          <button
            onclick={carne}
            disabled={printingCarne || !canPrintCarne(session.settings)}
            title={!canPrintCarne(session.settings)
              ? 'Escolha o tipo de carnê em Configurações (F12)'
              : session.settings.carneFormat === 'a4' ? 'Abre o carnê em folha A4 para imprimir' : 'Imprime as parcelas em aberto na matricial'}
          >
            <Icon name="printer" size={16} /> {printingCarne ? 'Enviando…' : 'Imprimir carnê'}
          </button>
        {/if}
        <button class="primary" onclick={reprint} disabled={!canPrintReceipt(session.settings) || d.status === 'cancelled'}>
          <Icon name="printer" size={16} /> Imprimir comprovante <kbd>P</kbd>
        </button>
      </div>
    {/if}
  </aside>
</div>

{#if canceling && detail}
  <Modal title={`Cancelar venda #${detail.code}`} onclose={() => (canceling = false)} width="460px">
    <form id="cancel-sale" class="cform" onsubmit={confirmCancel}>
      <p class="muted">
        {fmt(detail.total)} · {PAYMENT_LABELS[detail.payment_type] ?? detail.payment_type}{#if detail.customer} · {detail.customer.name}{/if}.
        O estoque volta e a venda sai do caixa.
      </p>
      <div class="chips">
        {#each REASONS as r (r)}
          <button type="button" class:selected={reason === r} onclick={() => (reason = r)}>{r}</button>
        {/each}
      </div>
      <!-- svelte-ignore a11y_autofocus -->
      <label>Motivo <input bind:value={reason} maxlength="255" placeholder="Por que está cancelando?" autofocus /></label>
      {#if cancelError}<div class="alert">{cancelError}</div>{/if}
    </form>
    {#snippet footer()}
      <button onclick={() => (canceling = false)}>Voltar</button>
      <button class="primary dangerfill" type="submit" form="cancel-sale" disabled={cancelBusy || reason.trim().length < 3}>
        {cancelBusy ? 'Cancelando…' : 'Cancelar venda'}
      </button>
    {/snippet}
  </Modal>
{/if}

{#if editing && detail}
  <Modal title={`Alterar vendedor e data · venda #${detail.code}`} onclose={() => (editing = false)} width="440px">
    <form id="edit-sale" class="cform" onsubmit={confirmEdit}>
      <p class="muted">Comissão e relatórios passam a contar no vendedor e no dia novos. Parcelas, recebimentos e caixa não mudam.</p>
      <label>Vendedor
        <select bind:value={editSeller}>
          {#if detail.seller && !editSellers.some((s) => s.id === detail?.seller?.id)}
            <option value={detail.seller.id}>{detail.seller.name}</option>
          {/if}
          {#each editSellers as s (s.id)}
            <option value={s.id}>{s.name}</option>
          {/each}
        </select>
      </label>
      <label>Data da venda <input type="date" max={todayIso()} bind:value={editDate} required /></label>
      {#if editError}<div class="alert">{editError}</div>{/if}
    </form>
    {#snippet footer()}
      <button onclick={() => (editing = false)}>Voltar</button>
      <button class="primary" type="submit" form="edit-sale" disabled={editBusy || !editDate || editDate > todayIso()}>
        {editBusy ? 'Salvando…' : 'Salvar alteração'}
      </button>
    {/snippet}
  </Modal>
{/if}

{#if changing && detail}
  <Modal title={`Alterar pagamento · venda #${detail.code}`} onclose={() => (changing = false)} width="520px">
    <form id="change-payment" class="cform" onsubmit={confirmChange}>
      <p class="muted">
        {#if detail.payment_type === 'crediario'}
          O que já foi recebido fica como está. O saldo em aberto de {fmt(changeBalance)} é dividido de novo.
        {:else}
          Itens, total e estoque não mudam. O caixa em que a venda entrou é corrigido para a nova forma.
        {/if}
      </p>
      <div class="chips">
        {#each changeTypes as t (t)}
          <button type="button" class:selected={changeType === t} onclick={() => (changeType = t)}>{PAYMENT_LABELS[t] ?? t}</button>
        {/each}
      </div>
      {#if changeReceived}<p class="muted small">A venda já tem recebimento: para quitar o saldo à vista, use Receber.</p>{/if}
      {#if changeType === 'crediario'}
        <div class="parcels">
          {#each Array.from({ length: maxCount }, (_, i) => i + 1) as n (n)}
            <button type="button" class:selected={changeCount === n} onclick={() => (changeCount = n)}>
              <strong>{n}×</strong>
              <small>{fmt(round2(changeBalance / n))}</small>
            </button>
          {/each}
        </div>
        <div class="chips">
          {#each CHANGE_INTERVALS as [d, name] (d)}
            <button type="button" class:selected={changeDays === d} onclick={() => setChangeDays(d)}>{name}</button>
          {/each}
        </div>
        <label>1º vencimento <input type="date" min={todayIso()} bind:value={changeFirstDue} /></label>
        <div class="newplan">
          {#each changePlan as p (p.label)}
            <div><span>{p.label}</span><span class="muted">{p.due ? fmtDate(p.due) : ''}</span><strong>{fmt(p.amount)}</strong></div>
          {/each}
        </div>
      {/if}
      <label>Motivo <input bind:value={changeReason} maxlength="255" placeholder="Por que está alterando?" /></label>
      {#if changeError}<div class="alert">{changeError}</div>{/if}
    </form>
    {#snippet footer()}
      <button onclick={() => (changing = false)}>Voltar</button>
      <button class="primary" type="submit" form="change-payment" disabled={changeBusy || !!changeProblem} title={changeProblem}>
        {changeBusy ? 'Salvando…' : 'Salvar alteração'}
      </button>
    {/snippet}
  </Modal>
{/if}

<style>
  .parcels {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 6px;
  }
  .parcels button {
    height: 52px;
    flex-direction: column;
    justify-content: center;
    gap: 1px;
    padding: 0 4px;
    border-radius: 12px;
  }
  .parcels strong {
    font-size: 14px;
    font-weight: 800;
  }
  .parcels small {
    font-size: 10px;
    font-weight: 600;
    opacity: 0.75;
  }
  .newplan {
    max-height: 150px;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: 12px;
  }
  .newplan div {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 6px 12px;
    font-size: 13px;
  }
  .newplan div strong {
    margin-left: auto;
  }
  .cform {
    display: grid;
    gap: 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chips button {
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    font-size: 13px;
  }
  .dangerfill {
    background: var(--danger);
    box-shadow: none;
  }
  .dangerfill:hover:not(:disabled) {
    background: #991b1b;
  }
  .screen {
    height: 100%;
    display: flex;
    min-height: 0;
  }
  .listcol {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 20px 24px;
  }
  .filters {
    display: grid;
    gap: 10px;
  }
  .search {
    position: relative;
    display: block;
  }
  .search input {
    height: 52px;
    border-radius: 14px;
    border-width: 2px;
    padding: 0 60px 0 44px;
    font-size: 16px;
    font-weight: 600;
  }
  .lens {
    position: absolute;
    left: 14px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--faint);
    display: flex;
  }
  .search kbd {
    position: absolute;
    right: 14px;
    top: 50%;
    transform: translateY(-50%);
  }
  .wrap {
    flex-wrap: wrap;
  }
  .copy {
    height: 30px;
    width: 30px;
    padding: 0;
  }
  .link {
    height: auto;
    padding: 0;
    justify-self: start;
    color: var(--brand);
    font-size: 12px;
    font-weight: 700;
    white-space: nowrap;
  }
  .day {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1 1 220px;
  }
  .day .nav {
    width: 40px;
    padding: 0;
    font-size: 20px;
  }
  .day .label {
    flex: 1;
    gap: 8px;
    text-transform: capitalize;
    color: var(--ink);
  }
  .day .today {
    padding: 0 12px;
    color: var(--brand);
  }
  .day .native {
    position: absolute;
    left: 44px;
    bottom: 0;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  .wrap > select {
    width: auto;
    flex: 1 1 150px;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
    color: var(--ink-2);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .sum {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 4px;
    font-size: 13px;
    font-weight: 700;
    color: var(--muted);
  }
  .sum strong {
    font-size: 20px;
    color: var(--ink);
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: grid;
    gap: 6px;
    align-content: start;
  }
  .item {
    height: auto;
    padding: 12px 14px;
    justify-content: flex-start;
    gap: 14px;
    text-align: left;
    border-radius: 14px;
  }
  .item.on {
    border-color: var(--brand);
    background: var(--brand-50);
  }
  .item.cancel .mid strong,
  .item.cancel .right strong {
    text-decoration: line-through;
    color: var(--faint);
  }
  .code {
    font-weight: 800;
    color: var(--muted);
    min-width: 56px;
  }
  .mid {
    flex: 1;
    min-width: 0;
    display: grid;
  }
  .mid strong {
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mid span,
  .small {
    font-size: 12px;
    color: var(--muted);
  }
  .right {
    display: grid;
    justify-items: end;
    gap: 4px;
  }
  .right strong {
    color: var(--ink);
    font-size: 15px;
  }
  .empty {
    padding: 40px 0;
    text-align: center;
  }
  .pager {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .detail {
    width: 440px;
    flex: none;
    display: flex;
    flex-direction: column;
    background: #fff;
    border-left: 1px solid var(--line);
    min-height: 0;
  }
  .none {
    height: 100%;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 6px;
    color: var(--faint);
    text-align: center;
  }
  .none strong {
    color: var(--ink);
  }
  .dhead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding: 18px;
    border-bottom: 1px solid var(--line-soft);
  }
  .dhead > div {
    display: grid;
    gap: 2px;
  }
  .dhead > .status {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .menu {
    position: relative;
  }
  .more {
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 10px;
    color: var(--ink-2);
  }
  .more.on {
    border-color: var(--brand);
    color: var(--brand);
  }
  .pop {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 20;
    min-width: 220px;
    display: grid;
    padding: 6px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  }
  .pop button {
    height: 40px;
    justify-content: flex-start;
    gap: 10px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: none;
    box-shadow: none;
    font-weight: 600;
    color: var(--ink);
  }
  .pop button:hover {
    background: var(--brand-50);
  }
  .pop button.danger {
    color: var(--danger);
  }
  .pop button.danger:hover {
    background: #fef2f2;
  }
  h2 {
    font-size: 20px;
    font-weight: 800;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 6px 18px 18px;
  }
  .block {
    padding: 14px 0;
    border-bottom: 1px solid var(--line-soft);
    display: grid;
    gap: 8px;
  }
  .block.grid2 > div {
    display: grid;
    gap: 2px;
  }
  .lbl {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .line {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: 14px;
  }
  .line > span:first-child {
    display: grid;
  }
  .line.total {
    font-size: 17px;
    font-weight: 800;
    padding-top: 4px;
  }
  .gap {
    gap: 8px;
  }
  .red {
    color: var(--danger);
  }
  .strike {
    text-decoration: line-through;
    color: var(--faint);
  }
  .actions {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
    padding: 14px 18px;
    border-top: 1px solid var(--line);
  }
</style>
