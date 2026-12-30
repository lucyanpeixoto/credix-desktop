<script lang="ts">
  import type { Category, CommissionReport, Customer, DaySummary, OverdueReport, OverdueRow, Product } from '../api'
  import { Attempt } from '../attempt'
  import { fmt, fmtDate, PAYMENT_LABELS, parseMoney, todayIso } from '../money'
  import { openInBrowser } from '../printer'
  import { session } from '../session.svelte'
  import Icon from '../ui/Icon.svelte'

  // Gestão no caixa, só para gerente e dono: o que eles abriam no painel no
  // meio do dia. Cada seção carrega quando é aberta e tem o seu "Atualizar".
  let {
    active,
    onreceive,
    onfile,
  }: {
    active: boolean
    onreceive: (c: Customer) => void
    onfile: (c: Customer) => void
  } = $props()

  type Section = 'dia' | 'atrasados' | 'comissoes' | 'produtos'
  let section = $state<Section>('dia')
  let loading = $state(false)
  let error = $state('')
  let notice = $state('')

  const message = (e: unknown) => String((e as Error)?.message ?? e)

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    loading = true
    error = ''
    try {
      return await fn()
    } catch (e) {
      error = message(e)
      return null
    } finally {
      loading = false
    }
  }

  // O dia
  let dayDate = $state(todayIso())
  let day = $state<DaySummary | null>(null)
  async function loadDay() {
    day = (await run(() => session.api.daySummary(dayDate))) ?? day
  }
  const dayDiff = $derived(day ? day.sales.total - day.sales.previous_total : 0)

  // Atrasados
  let overdue = $state<OverdueReport | null>(null)
  let overdueSearch = $state('')
  async function loadOverdue() {
    overdue = (await run(() => session.api.overdue())) ?? overdue
  }
  const overdueRows = $derived.by(() => {
    const term = overdueSearch.trim().toLowerCase()
    const rows = overdue?.data ?? []
    return term ? rows.filter((r) => r.customer.name.toLowerCase().includes(term)) : rows
  })
  const asCustomer = (r: OverdueRow): Customer => ({
    id: r.customer.id,
    code: r.customer.code,
    name: r.customer.name,
    cpf_formatted: null,
    phone_formatted: r.customer.phone_formatted,
  })
  async function whatsapp(r: OverdueRow) {
    if (!r.whatsapp_url) return
    try {
      await openInBrowser(r.whatsapp_url)
    } catch (e) {
      error = message(e)
    }
  }

  // Comissões
  let month = $state(todayIso().slice(0, 7))
  let commissions = $state<CommissionReport | null>(null)
  async function loadCommissions() {
    commissions = (await run(() => session.api.commissions(month))) ?? commissions
  }
  const pct = (v: number) => `${String(Math.round(v * 100) / 100).replace('.', ',')}%`

  // Produtos
  let productSearch = $state('')
  let products = $state<Product[]>([])
  let product = $state<Product | null>(null)
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  let priceText = $state('')
  /** Quantidade contada, por variação (ou 'p' para o produto sem grade). */
  let counts = $state<Record<string, string>>({})
  /** Etiquetas a imprimir, na mesma chave. */
  let labels = $state<Record<string, string>>({})
  const stockAttempt = new Attempt()

  async function searchProducts() {
    const res = await run(() => session.api.products(productSearch.trim(), 20))
    if (res) products = res.data
  }
  function onProductSearch() {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(searchProducts, 300)
  }
  function selectProduct(p: Product) {
    product = p
    creating = false
    notice = ''
    priceText = fmt(p.price)
    counts = {}
    labels = {}
  }
  function replaceProduct(p: Product) {
    products = products.some((x) => x.id === p.id) ? products.map((x) => (x.id === p.id ? p : x)) : [p, ...products]
    product = p
    priceText = fmt(p.price)
  }
  const rows = $derived(
    !product
      ? []
      : product.has_variants && product.variants?.length
        ? product.variants.map((v) => ({ key: v.id, label: v.label, stock: v.stock, variantId: v.id as string | null }))
        : [{ key: 'p', label: 'Sem grade', stock: product.stock ?? 0, variantId: null as string | null }],
  )

  async function savePrice() {
    if (!product) return
    const price = parseMoney(priceText)
    if (price <= 0) return void (error = 'Informe o preço.')
    const res = await run(() => session.api.setProductPrice(product!.id, price))
    if (res) {
      replaceProduct(res.data)
      notice = `Preço de ${res.data.name} salvo: ${fmt(res.data.price)}.`
    }
  }
  async function saveCount(key: string, variantId: string | null) {
    if (!product) return
    const text = (counts[key] ?? '').trim()
    const n = Number(text)
    if (text === '' || !Number.isInteger(n) || n < 0) return void (error = 'Informe a quantidade contada.')
    const body = { id: product.id, n, variantId }
    const res = await run(() => session.api.setProductStock(product!.id, n, variantId, stockAttempt.keyFor(body)))
    if (res) {
      stockAttempt.reset()
      replaceProduct(res.data)
      counts = { ...counts, [key]: '' }
      notice = 'Estoque acertado.'
    }
  }
  const labelTotal = $derived(Object.values(labels).reduce((s, v) => s + (Number(v) > 0 ? Math.floor(Number(v)) : 0), 0))
  function fillLabels() {
    labels = Object.fromEntries(rows.map((r) => [r.key, String(Math.max(0, r.stock))]))
  }
  async function printLabels() {
    if (!product || labelTotal === 0) return
    const items: Record<string, number> = {}
    const variants: Record<string, number> = {}
    for (const r of rows) {
      const n = Math.floor(Number(labels[r.key] ?? 0))
      if (!(n > 0)) continue
      if (r.variantId) variants[r.variantId] = n
      else items[product.id] = n
    }
    const res = await run(() => session.api.labelSheet(items, variants))
    if (!res) return
    try {
      await openInBrowser(res.url)
      notice = `Folha com ${labelTotal} etiqueta(s) aberta no navegador para imprimir.`
    } catch (e) {
      error = message(e)
    }
  }

  // Peça nova
  let creating = $state(false)
  let categories = $state<Category[]>([])
  let form = $state({ name: '', price: '', category: '', stock: '', grade: true })
  let grade = $state<{ size: string; color: string; stock: string }[]>([{ size: '', color: '', stock: '' }])
  const createAttempt = new Attempt()

  async function startCreating() {
    creating = true
    product = null
    notice = ''
    if (!categories.length) {
      const res = await run(() => session.api.categories())
      if (res) categories = res.data.filter((c) => !c.parent_id)
    }
  }
  const gradeRows = $derived(grade.filter((g) => g.size.trim() || g.color.trim()))
  const formProblem = $derived.by(() => {
    if (!form.name.trim()) return 'Informe o nome da peça.'
    if (parseMoney(form.price) <= 0) return 'Informe o preço de venda.'
    if (!form.category) return 'Escolha a categoria.'
    if (form.grade) {
      if (!gradeRows.length) return 'Informe ao menos um tamanho ou cor.'
      if (gradeRows.some((g) => !(Number.isInteger(Number(g.stock)) && Number(g.stock) >= 0) || g.stock.trim() === '')) return 'Informe a quantidade de cada linha da grade.'
    } else if (form.stock.trim() === '' || !(Number.isInteger(Number(form.stock)) && Number(form.stock) >= 0)) {
      return 'Informe a quantidade.'
    }
    return ''
  })
  async function create() {
    if (formProblem) return
    const body = {
      name: form.name.trim(),
      price: parseMoney(form.price),
      category_id: form.category,
      ...(form.grade
        ? { variants: gradeRows.map((g) => ({ size: g.size.trim() || null, color: g.color.trim() || null, stock: Number(g.stock) })) }
        : { stock: Number(form.stock) }),
    }
    const res = await run(() => session.api.quickProduct(body, createAttempt.keyFor(body)))
    if (!res) return
    createAttempt.reset()
    form = { name: '', price: '', category: form.category, stock: '', grade: form.grade }
    grade = [{ size: '', color: '', stock: '' }]
    selectProduct(res.data)
    replaceProduct(res.data)
    fillLabels()
    notice = `${res.data.name} cadastrado com o código ${res.data.sku ?? '—'}. As etiquetas já estão preenchidas com a quantidade.`
  }

  function refresh() {
    notice = ''
    if (section === 'dia') loadDay()
    else if (section === 'atrasados') loadOverdue()
    else if (section === 'comissoes') loadCommissions()
    else searchProducts()
  }
  function open(s: Section) {
    section = s
    error = ''
    notice = ''
    if (s === 'dia' && !day) loadDay()
    if (s === 'atrasados' && !overdue) loadOverdue()
    if (s === 'comissoes' && !commissions) loadCommissions()
    if (s === 'produtos' && !products.length) searchProducts()
  }

  // Ao entrar na aba, o dia é recarregado: é o número que muda a toda hora.
  let wasActive = false
  $effect(() => {
    if (active && !wasActive) refresh()
    wasActive = active
  })
</script>

<div class="screen">
  <div class="top">
    <div class="tabs">
      <button class:selected={section === 'dia'} onclick={() => open('dia')}>O dia</button>
      <button class:selected={section === 'atrasados'} onclick={() => open('atrasados')}>Atrasados{#if overdue}{' '}({overdue.summary.customers}){/if}</button>
      <button class:selected={section === 'comissoes'} onclick={() => open('comissoes')}>Comissões</button>
      <button class:selected={section === 'produtos'} onclick={() => open('produtos')}>Produtos e etiquetas</button>
    </div>
    <span class="spacer"></span>
    <button onclick={refresh} disabled={loading}>{loading ? 'Carregando…' : 'Atualizar'}</button>
  </div>

  {#if error}<div class="alert">{error}</div>{/if}
  {#if notice}<div class="alert ok">{notice}</div>{/if}

  <div class="body">
    {#if section === 'dia'}
      <div class="row">
        <label class="inline">Dia <input type="date" max={todayIso()} bind:value={dayDate} onchange={loadDay} /></label>
      </div>
      {#if day}
        <div class="cards">
          <div class="card"><span class="lbl">Vendido</span><strong>{fmt(day.sales.total)}</strong><span class="small">{day.sales.count} venda(s)</span></div>
          <div class="card"><span class="lbl">Ticket médio</span><strong>{fmt(day.sales.avg_ticket)}</strong></div>
          <div class="card">
            <span class="lbl">Dia anterior</span><strong>{fmt(day.sales.previous_total)}</strong>
            <span class="small" class:up={dayDiff > 0} class:down={dayDiff < 0}>{dayDiff >= 0 ? '+' : '−'}{fmt(Math.abs(dayDiff))}</span>
          </div>
          <div class="card"><span class="lbl">Crediário recebido</span><strong>{fmt(day.received.total)}</strong><span class="small">{day.received.count} recebimento(s)</span></div>
        </div>
        <div class="split">
          <section>
            <h3>Por vendedor</h3>
            {#if day.by_seller.length}
              <table>
                <thead><tr><th>Vendedor</th><th class="n">Vendas</th><th class="n">Total</th></tr></thead>
                <tbody>
                  {#each day.by_seller as s (s.seller_id)}
                    <tr><td>{s.name}</td><td class="n">{s.count}</td><td class="n"><strong>{fmt(s.total)}</strong></td></tr>
                  {/each}
                </tbody>
              </table>
            {:else}<p class="muted">Nenhuma venda em {fmtDate(day.date)}.</p>{/if}
          </section>
          <section>
            <h3>Por forma de pagamento</h3>
            {#if day.by_payment.length}
              <table>
                <thead><tr><th>Forma</th><th class="n">Vendas</th><th class="n">Total</th></tr></thead>
                <tbody>
                  {#each day.by_payment as p (p.payment_type)}
                    <tr><td>{PAYMENT_LABELS[p.payment_type] ?? p.payment_type}</td><td class="n">{p.count}</td><td class="n"><strong>{fmt(p.total)}</strong></td></tr>
                  {/each}
                </tbody>
              </table>
            {:else}<p class="muted">Sem vendas no dia.</p>{/if}
          </section>
        </div>
      {/if}
    {:else if section === 'atrasados'}
      {#if overdue}
        <div class="cards">
          <div class="card"><span class="lbl">Em atraso</span><strong class="down">{fmt(overdue.summary.overdue)}</strong><span class="small">sem juros e multa</span></div>
          <div class="card"><span class="lbl">Clientes</span><strong>{overdue.summary.customers}</strong></div>
          <div class="card"><span class="lbl">Parcelas vencidas</span><strong>{overdue.summary.installments}</strong></div>
          <div class="card"><span class="lbl">Do total em aberto</span><strong>{String(overdue.summary.rate).replace('.', ',')}%</strong><span class="small">{fmt(overdue.summary.open)} em aberto</span></div>
        </div>
        <div class="row">
          <input class="grow" bind:value={overdueSearch} placeholder="Filtrar pelo nome do cliente" aria-label="Filtrar pelo nome do cliente" />
        </div>
        {#if overdueRows.length}
          <table>
            <thead><tr><th>Cliente</th><th class="n">Em atraso</th><th class="n">Parcelas</th><th>Atraso</th><th>Telefone</th><th></th></tr></thead>
            <tbody>
              {#each overdueRows as r (r.customer.id)}
                <tr>
                  <td><strong>{r.customer.name}</strong></td>
                  <td class="n"><strong class="down">{fmt(r.overdue)}</strong></td>
                  <td class="n">{r.installments}</td>
                  <td>{r.max_days} dia(s) <span class="small">· desde {fmtDate(r.oldest_due)}</span></td>
                  <td>{r.customer.phone_formatted ?? '—'}</td>
                  <td class="acts">
                    <button onclick={() => whatsapp(r)} disabled={!r.whatsapp_url} title={r.whatsapp_url ? 'Abre o WhatsApp com a mensagem de cobrança pronta' : 'Cliente sem telefone no cadastro'}><Icon name="chat" size={15} /> WhatsApp</button>
                    <button class="primary" onclick={() => onreceive(asCustomer(r))}><Icon name="cash" size={15} /> Receber</button>
                    <button class="ghost" onclick={() => onfile(asCustomer(r))}>Ficha</button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}<p class="muted">{overdue.data.length ? 'Nenhum cliente com esse nome.' : 'Ninguém em atraso.'}</p>{/if}
      {/if}
    {:else if section === 'comissoes'}
      <div class="row">
        <label class="inline">Mês <input type="month" max={todayIso().slice(0, 7)} bind:value={month} onchange={loadCommissions} /></label>
      </div>
      {#if commissions}
        <div class="cards">
          <div class="card"><span class="lbl">Comissão total</span><strong>{fmt(commissions.total)}</strong></div>
        </div>
        {#if commissions.data.length}
          <table>
            <thead><tr><th>Vendedor</th><th class="n">À vista</th><th class="n">Crediário recebido</th><th class="n">Devoluções</th><th class="n">Base</th><th class="n">%</th><th class="n">Comissão</th></tr></thead>
            <tbody>
              {#each commissions.data as c (c.seller_id)}
                <tr>
                  <td><strong>{c.name}</strong></td>
                  <td class="n">{fmt(c.cash)} <span class="small">· {c.cash_count}</span></td>
                  <td class="n">{fmt(c.credit)}</td>
                  <td class="n">{c.returned > 0 ? `−${fmt(c.returned)}` : '—'}</td>
                  <td class="n">{fmt(c.base)}</td>
                  <td class="n">{pct(c.percent)}</td>
                  <td class="n"><strong>{fmt(c.commission)}</strong></td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="small">Venda à vista e crediário recebido no mês, sem juros e multa.</p>
        {:else}<p class="muted">Nada no período.</p>{/if}
      {/if}
    {:else}
      <div class="products">
        <aside>
          <div class="row">
            <input class="grow" bind:value={productSearch} oninput={onProductSearch} placeholder="Buscar produto ou código" aria-label="Buscar produto ou código" />
            <button class="primary" onclick={startCreating}><Icon name="plus" size={15} /> Peça nova</button>
          </div>
          <div class="plist">
            {#each products as p (p.id)}
              <button class="pitem" class:on={product?.id === p.id} onclick={() => selectProduct(p)}>
                <span class="pname">{p.name}</span>
                <span class="small">{p.sku ?? 's/ código'} · {fmt(p.price)} · {p.stock ?? 0} un.</span>
              </button>
            {:else}
              <p class="muted">Nenhum produto encontrado.</p>
            {/each}
          </div>
        </aside>

        <section class="detail">
          {#if creating}
            <h3>Peça nova</h3>
            <p class="small">O essencial para vender e etiquetar. Custo, fornecedor e foto continuam no painel.</p>
            <div class="grid">
              <label class="wide">Nome <input bind:value={form.name} maxlength="255" placeholder="Ex.: Blusa canelada manga longa" /></label>
              <label>Preço de venda <input bind:value={form.price} inputmode="decimal" placeholder="R$ 0,00" /></label>
              <label>Categoria
                <select bind:value={form.category}>
                  <option value="">Escolha…</option>
                  {#each categories as c (c.id)}<option value={c.id}>{c.label ?? c.name}</option>{/each}
                </select>
              </label>
            </div>
            <label class="check"><input type="checkbox" bind:checked={form.grade} /> Tem tamanho ou cor (grade)</label>
            {#if form.grade}
              <table class="gradet">
                <thead><tr><th>Tamanho</th><th>Cor</th><th class="n">Quantidade</th><th></th></tr></thead>
                <tbody>
                  {#each grade as g, i (i)}
                    <tr>
                      <td><input bind:value={g.size} maxlength="30" placeholder="P, M, 38…" /></td>
                      <td><input bind:value={g.color} maxlength="40" placeholder="opcional" /></td>
                      <td class="n"><input class="qty" bind:value={g.stock} inputmode="numeric" placeholder="0" /></td>
                      <td><button class="ghost" onclick={() => (grade = grade.filter((_, j) => j !== i))} disabled={grade.length === 1} aria-label="Remover linha"><Icon name="x" size={14} /></button></td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <button class="ghost" onclick={() => (grade = [...grade, { size: '', color: grade[grade.length - 1]?.color ?? '', stock: '' }])}><Icon name="plus" size={14} /> Outra linha</button>
            {:else}
              <label class="short">Quantidade <input class="qty" bind:value={form.stock} inputmode="numeric" placeholder="0" /></label>
            {/if}
            {#if formProblem}<div class="alert warn">{formProblem}</div>{/if}
            <div class="row end">
              <button onclick={() => (creating = false)}>Cancelar</button>
              <button class="primary" onclick={create} disabled={loading || !!formProblem}>{loading ? 'Gravando…' : 'Cadastrar peça'}</button>
            </div>
          {:else if product}
            <h3>{product.name}</h3>
            <p class="small">Código {product.sku ?? '—'}</p>
            <div class="row">
              <label class="inline">Preço de venda <input class="money" bind:value={priceText} inputmode="decimal" /></label>
              <button onclick={savePrice} disabled={loading || parseMoney(priceText) === product.price}>Salvar preço</button>
            </div>
            <table>
              <thead><tr><th>Tamanho / cor</th><th class="n">Estoque</th><th class="n">Contado</th><th></th><th class="n">Etiquetas</th></tr></thead>
              <tbody>
                {#each rows as r (r.key)}
                  <tr>
                    <td>{r.label}</td>
                    <td class="n"><strong class:down={r.stock <= 0}>{r.stock}</strong></td>
                    <td class="n"><input class="qty" bind:value={counts[r.key]} inputmode="numeric" placeholder="—" aria-label={`Quantidade contada de ${r.label}`} /></td>
                    <td><button onclick={() => saveCount(r.key, r.variantId)} disabled={loading || !(counts[r.key] ?? '').trim()}>Acertar</button></td>
                    <td class="n"><input class="qty" bind:value={labels[r.key]} inputmode="numeric" placeholder="0" aria-label={`Etiquetas de ${r.label}`} /></td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <div class="row end">
              <button class="ghost" onclick={fillLabels}>Uma etiqueta por peça</button>
              <button class="primary" onclick={printLabels} disabled={loading || labelTotal === 0}><Icon name="printer" size={15} /> Imprimir {labelTotal || ''} etiqueta(s)</button>
            </div>
            <p class="small">"Contado" acerta o estoque para a quantidade que está na prateleira e fica registrado como ajuste. As etiquetas abrem no navegador, na folha Pimaco padrão da loja.</p>
          {:else}
            <p class="muted">Escolha um produto para corrigir preço, acertar estoque ou imprimir etiquetas, ou cadastre uma peça nova.</p>
          {/if}
        </section>
      </div>
    {/if}
  </div>
</div>

<style>
  .screen {
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 20px;
  }
  .top,
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .row.end {
    justify-content: flex-end;
  }
  .spacer {
    flex: 1;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .tabs {
    display: inline-flex;
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    background: var(--soft);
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
    font-weight: 700;
    box-shadow: 0 1px 2px rgb(15 23 42 / 10%);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: grid;
    gap: 14px;
    align-content: start;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 10px;
  }
  .card {
    display: grid;
    gap: 2px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: #fff;
  }
  .card strong {
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .lbl {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .small {
    font-size: 12px;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .up {
    color: var(--ok);
  }
  .down {
    color: #b91c1c;
  }
  .split {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 16px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 14px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
    font-size: 13px;
  }
  th {
    text-align: left;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
  }
  td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--soft);
    vertical-align: middle;
  }
  tr:last-child td {
    border-bottom: 0;
  }
  .n {
    text-align: right;
    white-space: nowrap;
  }
  .acts {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }
  .inline {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .products {
    display: grid;
    grid-template-columns: minmax(280px, 380px) minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }
  aside,
  .detail {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .plist {
    display: grid;
    gap: 4px;
    max-height: 60vh;
    overflow: auto;
  }
  .pitem {
    display: grid;
    gap: 2px;
    height: auto;
    padding: 8px 10px;
    text-align: left;
    justify-items: start;
  }
  .pitem.on {
    border-color: var(--brand);
    background: var(--soft);
  }
  .pname {
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .grid .wide {
    grid-column: 1 / -1;
  }
  .grid label,
  .short {
    display: grid;
    gap: 4px;
    font-size: 13px;
  }
  .short {
    max-width: 160px;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .qty {
    width: 84px;
    text-align: right;
  }
  .money {
    width: 130px;
  }
  .gradet input {
    width: 100%;
  }
  .gradet .qty {
    width: 84px;
  }
</style>
