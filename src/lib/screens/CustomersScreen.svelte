<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import type { Customer, CustomerFile, Receivable, Sale, SaleDetail } from '../api'
  import CustomerForm from '../components/CustomerForm.svelte'
  import Modal from '../components/Modal.svelte'
  import { modalStack } from '../components/modalStack'
  import { fmt, fmtDate, PAYMENT_LABELS } from '../money'
  import { canPrintCarne, canPrintReceipt, printCarne, printCustomerFile, printReceipt, printSale, type PrintResult } from '../print'
  import { session } from '../session.svelte'
  import Icon from '../ui/Icon.svelte'

  let {
    active,
    pick = null,
    onpicked,
    onreceive,
    onopensale,
  }: {
    active: boolean
    /** Veio de "Ver ficha" no Receber ou na consulta de vendas: abre nesse cliente. */
    pick?: Customer | null
    onpicked?: () => void
    /** "Receber": abre o Receber no cliente. */
    onreceive?: (c: Customer) => void
    /** "Abrir em Vendas": leva a venda para a consulta (cancelar, receber, recibos). */
    onopensale?: (code: string) => void
  } = $props()

  const STATUS: Record<string, { label: string; cls: string }> = {
    completed: { label: 'Paga', cls: 'ok' },
    pending: { label: 'Em aberto', cls: 'soon' },
    cancelled: { label: 'Cancelada', cls: 'late' },
  }

  // Lista
  let searchEl = $state<HTMLInputElement>()
  let search = $state('')
  let page = $state(1)
  let list = $state<Customer[]>([])
  let lastPage = $state(1)
  let total = $state(0)
  let loading = $state(false)
  let error = $state('')
  let hl = $state(0)

  // Ficha
  let sel = $state<Customer | null>(null)
  let file = $state<CustomerFile | null>(null)
  let debt = $state<Receivable | null>(null)
  let sales = $state<Sale[]>([])
  let salesPage = $state(1)
  let salesLast = $state(1)
  let fileLoading = $state(false)
  let fileError = $state('')
  let section = $state<'vendas' | 'parcelas' | 'recebimentos'>('vendas')
  let expanded = $state<SaleDetail | null>(null)
  let expanding = $state<string | null>(null)
  let print = $state<PrintResult | null>(null)
  let printing = $state<string | null>(null)

  // Cadastro
  let editing = $state<false | 'new' | 'edit'>(false)
  let saving = $state(false)
  let valid = $state(false)
  let saved = $state('')

  let timer: ReturnType<typeof setTimeout> | undefined
  let openTimer: ReturnType<typeof setTimeout> | undefined
  let seq = 0
  let fseq = 0
  let eseq = 0
  let wasActive = false

  onMount(load)

  // Ao voltar para a aba, atualiza a lista e a ficha (pode ter venda ou recebimento novo).
  $effect(() => {
    if (active && !wasActive) {
      load()
      if (sel) loadFile()
      tick().then(() => searchEl?.focus())
    }
    wasActive = active
  })

  $effect(() => {
    const c = pick
    if (!c) return
    untrack(() => {
      onpicked?.()
      select(c)
    })
  })

  const cust = $derived(file?.customer ?? sel)
  const overdue = $derived(debt?.installments.filter((i) => i.days_late > 0).length ?? 0)
  const address = $derived.by(() => {
    const a = cust?.primary_address
    if (!a) return ''
    const street = [a.street, a.number].filter(Boolean).join(', ')
    const zip = a.zip_code?.replace(/^(\d{5})(\d{3})$/, '$1-$2')
    return [[street, a.complement].filter(Boolean).join(' - '), a.neighborhood, [a.city, a.state].filter(Boolean).join('/'), zip]
      .filter(Boolean)
      .join(' · ')
  })

  async function load() {
    const mine = ++seq
    loading = true
    error = ''
    try {
      const res = await session.api.customerList(search.trim(), page)
      if (mine !== seq) return
      list = res.data
      lastPage = res.meta?.last_page ?? 1
      total = res.meta?.total ?? res.data.length
      const at = sel ? list.findIndex((c) => c.id === sel!.id) : -1
      hl = at >= 0 ? at : 0
      if (list.length === 1 && sel?.id !== list[0].id) select(list[0])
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

  function onSearch() {
    clearTimeout(timer)
    timer = setTimeout(refilter, 300)
  }

  function select(c: Customer) {
    clearTimeout(openTimer)
    sel = c
    file = null
    debt = null
    sales = []
    salesPage = 1
    salesLast = 1
    expanded = null
    print = null
    saved = ''
    section = 'vendas'
    loadFile()
  }

  /** Cadastro, saldo e vendas de uma vez; cada parte que falhar não derruba as outras. */
  async function loadFile() {
    const c = sel
    if (!c) return
    const mine = ++fseq
    fileLoading = true
    fileError = ''
    const [f, d, s] = await Promise.allSettled([
      session.api.customer(c.id),
      session.api.receivable(c.id),
      session.api.sales({ customer_id: c.id, page: salesPage }),
    ])
    if (mine !== fseq) return
    if (f.status === 'fulfilled') file = f.value
    else fileError = (f.reason as Error).message
    debt = d.status === 'fulfilled' ? d.value : null
    if (s.status === 'fulfilled') {
      sales = s.value.data
      salesLast = s.value.meta?.last_page ?? 1
    }
    fileLoading = false
  }

  function salesTo(p: number) {
    salesPage = p
    expanded = null
    loadFile()
  }

  async function toggleSale(s: Sale) {
    print = null
    if (expanded?.id === s.id) {
      expanded = null
      return
    }
    const mine = ++eseq
    expanding = s.id
    try {
      const d = await session.api.sale(s.id)
      if (mine === eseq) expanded = d
    } catch (e) {
      if (mine === eseq) print = { ok: false, message: (e as Error).message }
    } finally {
      if (mine === eseq) expanding = null
    }
  }

  async function reprintSale() {
    if (!expanded || printing) return
    printing = 'sale'
    print = await printSale(expanded)
    printing = null
  }

  async function carne() {
    if (!expanded || printing) return
    printing = 'carne'
    print = await printCarne(expanded)
    printing = null
  }

  const canCarne = $derived(
    !!expanded && expanded.payment_type === 'crediario' && expanded.status !== 'cancelled'
      && (expanded.installments ?? []).some((i) => i.status !== 'paid' && i.status !== 'cancelled'),
  )

  /** 2ª via do recibo (marcada, sem abrir a gaveta). */
  async function reprintReceipt(r: CustomerFile['receipts'][number]) {
    if (!cust || printing) return
    printing = r.id
    print = await printReceipt(r.print, cust.name, false, true)
    printing = null
  }

  /** Ficha de cadastro em meia folha A4: dobrada, vira o envelope da via do carnê. */
  async function printFile() {
    if (!file || printing) return
    printing = 'file'
    print = await printCustomerFile(file.customer)
    printing = null
  }

  function onSaved(c: Customer) {
    const was = editing
    editing = false
    saved = was === 'new' ? 'Cliente cadastrado.' : 'Cadastro atualizado.'
    if (was === 'new') {
      search = ''
      page = 1
      select(c)
      saved = 'Cliente cadastrado.'
    } else {
      if (file) file = { ...file, customer: { ...file.customer, ...c } }
      sel = { ...sel!, ...c }
    }
    load()
  }

  function receive() {
    if (cust && (debt?.total_due ?? 0) > 0) onreceive?.(cust)
  }

  function keydown(e: KeyboardEvent) {
    if (!active || modalStack.open) return
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
      e.preventDefault()
      hl = e.key === 'ArrowDown' ? Math.min(hl + 1, list.length - 1) : Math.max(hl - 1, 0)
      // Segurando a seta, só abre a ficha de onde parar.
      clearTimeout(openTimer)
      const c = list[hl]
      openTimer = setTimeout(() => c.id !== sel?.id && select(c), 180)
    } else if (e.key === 'Enter' && list[hl] && (e.target as HTMLElement) === searchEl) {
      e.preventDefault()
      if (list[hl].id !== sel?.id) select(list[hl])
    } else if (e.key === 'F3') {
      e.preventDefault()
      searchEl?.focus()
    } else if (e.key === 'F6') {
      e.preventDefault()
      editing = 'new'
    } else if (e.key === 'F7' && file) {
      e.preventDefault()
      editing = 'edit'
    } else if (e.key === 'F2' && e.shiftKey && cust) {
      // F9 não: no Receber ele confirma, e um toque dobrado gravaria o recebimento.
      // O F2 do app já troca a aba; aqui só leva o cliente junto.
      e.preventDefault()
      receive()
    }
  }

  const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  const day = (s: Sale) => s.created_at_formatted.split(' ')[0]
  const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
</script>

<svelte:window onkeydown={keydown} />

<div class="screen">
  <section class="listcol">
    <div class="top">
      <label class="search">
        <span class="lens"><Icon name="search" size={18} /></span>
        <input bind:this={searchEl} bind:value={search} oninput={onSearch} placeholder="Buscar cliente" title="Busca por nome, CPF, telefone ou código do cliente" aria-label="Buscar cliente" />
        <kbd>F3</kbd>
      </label>
      <button class="new" title="Cadastrar um cliente novo" onclick={() => (editing = 'new')}><Icon name="plus" size={16} /> Novo <kbd>F6</kbd></button>
    </div>

    <div class="sum">
      <span>{total} {total === 1 ? 'cliente' : 'clientes'}{search.trim() ? ' na busca' : ''}</span>
    </div>

    <div class="list">
      {#if error}<div class="alert">{error}</div>{/if}
      {#each list as c, i (c.id)}
        <button class="item" class:on={sel?.id === c.id} class:hl={i === hl} onclick={() => ((hl = i), sel?.id !== c.id && select(c))}>
          <span class="avatar">{initials(c.name)}</span>
          <span class="mid">
            <strong>{c.name}</strong>
            <span>{[c.code ? `#${c.code}` : null, c.cpf_formatted, c.phone_formatted].filter(Boolean).join(' · ') || 'Sem CPF nem telefone'}</span>
          </span>
          {#if c.overdue_count}<span class="badge late">{c.overdue_count} em atraso</span>{/if}
        </button>
      {:else}
        <p class="muted empty">
          {#if loading}
            Carregando clientes…
          {:else if search.trim()}
            Nenhum cliente encontrado.
            <button class="ghost link" onclick={() => (editing = 'new')}>Cadastrar um novo</button>
          {:else}
            Nenhum cliente cadastrado.
          {/if}
        </p>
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

  <section class="file">
    {#if !cust}
      <div class="none">
        <Icon name="user" size={28} />
        <strong>Escolha um cliente</strong>
        <span class="muted">Use ↑ ↓ para passar pela lista, ou F6 para cadastrar.</span>
      </div>
    {:else}
      <div class="fhead">
        <span class="avatar big">{initials(cust.name)}</span>
        <div class="who">
          <h2>{cust.name}</h2>
          <span class="muted small">
            {[cust.code ? `#${cust.code}` : null, cust.created_at ? `cliente desde ${fmtDate(cust.created_at)}` : null].filter(Boolean).join(' · ')}
          </span>
        </div>
        <button onclick={() => (editing = 'edit')} disabled={!file}><Icon name="user" size={16} /> Editar <kbd>F7</kbd></button>
        <button onclick={printFile} disabled={!file || !!printing} title="Imprime a ficha de cadastro em meia folha A4"><Icon name="printer" size={16} /> {printing === 'file' ? 'Abrindo…' : 'Imprimir ficha'}</button>
        {#if onreceive}
          <button class="primary" onclick={receive} disabled={!debt || debt.total_due <= 0}><Icon name="cash" size={16} /> Receber <kbd>Shift+F2</kbd></button>
        {/if}
      </div>

      <div class="scroll">
        {#if fileError}<div class="alert">{fileError}</div>{/if}
        {#if saved}<div class="alert ok">{saved}</div>{/if}

        <div class="info">
          <div><span class="lbl">CPF</span><strong>{cust.cpf_formatted ?? '—'}</strong></div>
          <div><span class="lbl">Telefone</span><strong>{cust.phone_formatted ?? '—'}</strong></div>
          <div class="wide"><span class="lbl">Endereço</span><strong>{address || '—'}</strong></div>
          {#if cust.information}<div class="wide"><span class="lbl">Observações</span><span>{cust.information}</span></div>{/if}
        </div>

        <div class="cards">
          <div class="card" class:bad={overdue > 0}>
            <span class="lbl">Em aberto</span>
            <strong>{debt ? fmt(debt.total_due) : '…'}</strong>
            <span class="small">
              {#if !debt}&nbsp;
              {:else if overdue > 0}{overdue} {overdue === 1 ? 'parcela atrasada' : 'parcelas atrasadas'}
              {:else if debt.installments.length}{debt.installments.length} {debt.installments.length === 1 ? 'parcela a vencer' : 'parcelas a vencer'}
              {:else}Nada a receber{/if}
            </span>
          </div>
          <div class="card">
            <span class="lbl">Limite disponível</span>
            <strong>{!debt?.credit ? '…' : debt.credit.limit === null ? 'Sem limite' : fmt(debt.credit.available)}</strong>
            <span class="small">{#if debt?.credit && debt.credit.limit !== null}de {fmt(debt.credit.limit)}{:else if debt?.credit}usado {fmt(debt.credit.used)}{:else}&nbsp;{/if}</span>
          </div>
          <div class="card">
            <span class="lbl">Vale-troca</span>
            <strong>{file ? fmt(file.customer.credit_balance ?? 0) : '…'}</strong>
            <span class="small">{file && (file.customer.credit_balance ?? 0) > 0 ? 'Para usar na próxima venda' : 'Sem saldo'}</span>
          </div>
          <div class="card">
            <span class="lbl">Compras</span>
            <strong>{file ? fmt(file.stats.total_purchases) : '…'}</strong>
            <span class="small">
              {#if file}{file.stats.sales_count} {file.stats.sales_count === 1 ? 'venda' : 'vendas'}{#if file.stats.last_purchase}{' · '}última {fmtDate(file.stats.last_purchase)}{/if}{:else}&nbsp;{/if}
            </span>
          </div>
        </div>

        <div class="tabs">
          <button class:selected={section === 'vendas'} onclick={() => (section = 'vendas')}>Vendas{#if file}{' '}({file.stats.sales_count}){/if}</button>
          <button class:selected={section === 'parcelas'} onclick={() => (section = 'parcelas')}>Parcelas em aberto{#if debt}{' '}({debt.installments.length}){/if}</button>
          <button class:selected={section === 'recebimentos'} onclick={() => (section = 'recebimentos')}>Recebimentos{#if file}{' '}({file.receipts.length}){/if}</button>
        </div>

        {#if print}<div class="alert" class:ok={print.ok}>{print.ok ? (print.message ?? 'Comprovante impresso.') : `Não imprimiu: ${print.message}`}</div>{/if}

        {#if section === 'vendas'}
          <div class="rows">
            {#each sales as s (s.id)}
              <button class="rowbtn" class:on={expanded?.id === s.id} class:cancel={s.status === 'cancelled'} onclick={() => toggleSale(s)}>
                <span class="code">#{s.code}</span>
                <span class="mid">
                  <strong>{day(s)}</strong>
                  <span>{PAYMENT_LABELS[s.payment_type] ?? s.payment_type}{#if s.seller}{' · '}{s.seller.first_name}{/if}</span>
                </span>
                <span class="badge {STATUS[s.status]?.cls ?? ''}">{STATUS[s.status]?.label ?? s.status}</span>
                <strong class="val">{fmt(s.total)}</strong>
              </button>
              {#if expanding === s.id}<p class="muted small pad">Abrindo…</p>{/if}
              {#if expanded?.id === s.id}
                {@const d = expanded}
                <div class="exp">
                  {#each d.items ?? [] as it, i (i)}
                    <div class="line">
                      <span>{it.quantity}× {it.product_name}{#if it.variant_label}{' · '}{it.variant_label}{/if}</span>
                      <span class="num">{fmt(it.subtotal)}</span>
                    </div>
                  {/each}
                  {#if d.discount > 0}<div class="line muted"><span>Desconto</span><span class="num">− {fmt(d.discount)}</span></div>{/if}
                  <div class="line total"><span>Total</span><span class="num">{fmt(d.total)}</span></div>
                  <div class="acts">
                    {#if d.payment_type === 'crediario' && d.status !== 'cancelled'}
                      {#if (d.remaining_amount ?? 0) > 0}
                        <span class="badge soon">Falta pagar {fmt(d.remaining_amount)}</span>
                      {:else}
                        <span class="badge ok">Quitada</span>
                      {/if}
                    {/if}
                    {#if onopensale}<button class="ghost link" onclick={() => onopensale?.(String(d.code))}>Abrir em Vendas</button>{/if}
                    <span class="spacer"></span>
                    {#if canCarne}
                      <button onclick={carne} disabled={!!printing || !canPrintCarne(session.settings)} title={canPrintCarne(session.settings) ? 'Imprime as parcelas em aberto' : 'Escolha o tipo de carnê em Configurações (F12)'}>
                        <Icon name="printer" size={16} /> {printing === 'carne' ? 'Enviando…' : 'Carnê'}
                      </button>
                    {/if}
                    <button onclick={reprintSale} disabled={!!printing || !canPrintReceipt(session.settings) || d.status === 'cancelled'} title={canPrintReceipt(session.settings) ? 'Reimprimir o comprovante da venda' : 'Nenhuma impressora configurada (F12)'}>
                      <Icon name="printer" size={16} /> Comprovante
                    </button>
                  </div>
                </div>
              {/if}
            {:else}
              <p class="muted empty">{fileLoading ? 'Carregando…' : 'Nenhuma venda para este cliente.'}</p>
            {/each}
            {#if salesLast > 1}
              <div class="pager">
                <button disabled={salesPage <= 1} onclick={() => salesTo(salesPage - 1)}>Anterior</button>
                <span class="muted small">Página {salesPage} de {salesLast}</span>
                <button disabled={salesPage >= salesLast} onclick={() => salesTo(salesPage + 1)}>Próxima</button>
              </div>
            {/if}
          </div>
        {:else if section === 'parcelas'}
          <div class="rows">
            {#each debt?.installments ?? [] as p (p.id)}
              <div class="rowline">
                <span class="code">#{p.sale_code}</span>
                <span class="mid">
                  <strong>{p.is_down_payment ? 'Entrada' : `${p.installment_number}ª parcela`} · vence {fmtDate(p.due_date)}</strong>
                  {#if p.surcharge > 0}<span>{fmt(p.principal)} + {fmt(p.surcharge)} de acréscimo</span>{/if}
                </span>
                <span class="badge {p.days_late > 0 ? 'late' : ''}">{p.days_late > 0 ? `${p.days_late}d de atraso` : 'A vencer'}</span>
                <strong class="val" class:red={p.days_late > 0}>{fmt(p.principal + p.surcharge)}</strong>
              </div>
            {:else}
              <p class="muted empty">{!debt && fileLoading ? 'Carregando…' : 'Nenhuma parcela em aberto.'}</p>
            {/each}
            {#if debt && debt.installments.length}
              <div class="rowline totalrow"><span class="mid"><strong>Total em aberto</strong></span><strong class="val">{fmt(debt.total_due)}</strong></div>
            {/if}
          </div>
        {:else}
          <div class="rows">
            {#each file?.receipts ?? [] as r (r.id)}
              <div class="rowline">
                <span class="code">#{r.code}</span>
                <span class="mid">
                  <strong>{when(r.created_at)}</strong>
                  <span>{r.methods.join(', ')}{#if r.received_by}{' · '}{r.received_by}{/if}{#if r.status === 'reversed'}{' · estornado'}{/if}</span>
                </span>
                <strong class="val" class:strike={r.status === 'reversed'}>{fmt(r.total)}</strong>
                {#if r.status !== 'reversed'}
                  <button
                    class="copy"
                    onclick={() => reprintReceipt(r)}
                    disabled={!!printing || !canPrintReceipt(session.settings)}
                    title={canPrintReceipt(session.settings) ? 'Imprimir 2ª via do recibo' : 'Nenhuma impressora configurada (F12)'}
                  ><Icon name="printer" size={15} /> 2ª via</button>
                {/if}
              </div>
            {:else}
              <p class="muted empty">{!file && fileLoading ? 'Carregando…' : 'Nenhum recebimento deste cliente.'}</p>
            {/each}
            {#if (file?.receipts.length ?? 0) >= 30}<p class="muted small pad">Mostrando os 30 recebimentos mais recentes.</p>{/if}
          </div>
        {/if}
      </div>
    {/if}
  </section>
</div>

{#if editing}
  <Modal title={editing === 'new' ? 'Novo cliente' : 'Editar cliente'} onclose={() => (editing = false)} width="640px">
    <CustomerForm id="customer-form" customer={editing === 'edit' ? file?.customer : null} onsaved={onSaved} bind:saving bind:valid />
    {#snippet footer()}
      <button onclick={() => (editing = false)}>Voltar</button>
      <button class="primary" type="submit" form="customer-form" disabled={saving || !valid}>
        {saving ? 'Salvando…' : editing === 'new' ? 'Cadastrar' : 'Salvar'}
      </button>
    {/snippet}
  </Modal>
{/if}

<style>
  .screen {
    height: 100%;
    display: flex;
    min-height: 0;
  }
  .listcol {
    width: 36%;
    min-width: 300px;
    max-width: 440px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 20px 16px 20px 24px;
    min-height: 0;
  }
  .top {
    display: flex;
    gap: 8px;
  }
  .search {
    position: relative;
    display: block;
    flex: 1;
    min-width: 0;
  }
  .search input {
    height: 48px;
    border-radius: 14px;
    border-width: 2px;
    padding: 0 56px 0 44px;
    font-size: 15px;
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
  .new {
    height: 48px;
    flex: none;
    gap: 6px;
    padding: 0 12px;
    border-radius: 14px;
  }
  .sum {
    padding: 0 4px;
    font-size: 13px;
    font-weight: 700;
    color: var(--muted);
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: grid;
    gap: 4px;
    align-content: start;
  }
  .item {
    height: auto;
    padding: 9px 12px;
    justify-content: flex-start;
    gap: 12px;
    text-align: left;
    border-radius: 14px;
  }
  .item.hl {
    border-color: var(--brand-200);
  }
  .item.on {
    border-color: var(--brand);
    background: var(--brand-50);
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
  .mid span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .item .badge {
    flex: none;
  }
  .empty {
    padding: 32px 0;
    text-align: center;
  }
  .pad {
    padding: 4px 12px;
  }
  .pager {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .link {
    height: auto;
    padding: 0;
    color: var(--brand);
    font-size: 13px;
    font-weight: 700;
    white-space: nowrap;
  }
  .file {
    flex: 1;
    min-width: 0;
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
  .fhead {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 20px;
    border-bottom: 1px solid var(--line-soft);
  }
  .fhead .who {
    flex: 1;
    min-width: 0;
    display: grid;
  }
  .fhead button {
    flex: none;
    gap: 8px;
  }
  h2 {
    font-size: 20px;
    font-weight: 800;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .avatar.big {
    width: 44px;
    height: 44px;
    font-size: 16px;
    flex: none;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 14px 20px 20px;
    display: grid;
    gap: 14px;
    align-content: start;
  }
  .info {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 16px;
  }
  .info > div {
    display: grid;
    gap: 2px;
    min-width: 0;
    font-size: 14px;
  }
  .info strong {
    overflow-wrap: anywhere;
  }
  .info .wide {
    grid-column: 1 / -1;
  }
  .lbl {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }
  .card {
    display: grid;
    gap: 2px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--soft);
    min-width: 0;
  }
  .card strong {
    font-size: 18px;
    font-weight: 800;
    color: var(--ink);
    white-space: nowrap;
  }
  .card.bad {
    border-color: #fecaca;
    background: #fef2f2;
  }
  .card.bad strong,
  .card.bad .small,
  .red {
    color: var(--danger);
  }
  .tabs {
    display: inline-flex;
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    background: var(--soft);
    justify-self: start;
    max-width: 100%;
  }
  .tabs button {
    height: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    font-size: 13px;
    white-space: nowrap;
  }
  .tabs button.selected {
    background: #fff;
    color: var(--ink);
    box-shadow: 0 1px 2px rgb(15 23 42 / 10%);
  }
  .rows {
    display: grid;
    gap: 4px;
  }
  .rowbtn,
  .rowline {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 9px 12px;
    border-radius: 12px;
    text-align: left;
  }
  .rowbtn {
    height: auto;
    justify-content: flex-start;
  }
  .rowbtn.on {
    border-color: var(--brand);
    background: var(--brand-50);
  }
  .rowbtn.cancel .mid strong,
  .rowbtn.cancel .val,
  .strike {
    text-decoration: line-through;
    color: var(--faint);
  }
  .rowline {
    border: 1px solid var(--line-soft);
  }
  .totalrow {
    border: 0;
    font-size: 15px;
  }
  .code {
    font-weight: 800;
    color: var(--muted);
    min-width: 52px;
  }
  .val {
    color: var(--ink);
    font-size: 15px;
    min-width: 84px;
    text-align: right;
    white-space: nowrap;
  }
  .copy {
    height: 32px;
    padding: 0 10px;
    gap: 6px;
    font-size: 12px;
    flex: none;
  }
  .exp {
    display: grid;
    gap: 6px;
    margin: 0 0 6px 12px;
    padding: 10px 12px;
    border-left: 2px solid var(--brand-200);
  }
  .line {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 14px;
  }
  .line.total {
    font-weight: 800;
    padding-top: 6px;
    border-top: 1px solid var(--line-soft);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-top: 4px;
  }
  .acts button:not(.link) {
    height: 36px;
    gap: 8px;
  }
</style>
