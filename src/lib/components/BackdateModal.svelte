<script lang="ts" module>
  /** Venda que ficou no papel: o dia em que aconteceu e por que entra depois. */
  export interface Backdate {
    date: string
    reason: string
  }

  /** Até quantos dias atrás (o mesmo limite do servidor). */
  export const BACKDATE_DAYS = 60
</script>

<script lang="ts">
  // Venda de outro dia (só dono e gerente): a data e o motivo, obrigatório.
  // O servidor grava a venda naquele dia e no caixa daquele dia.
  import { dueDateIso, fmtDate, todayIso } from '../money'
  import Modal from './Modal.svelte'

  let {
    current = null,
    onpick,
    onclose,
  }: {
    current?: Backdate | null
    onpick: (b: Backdate | null) => void
    onclose: () => void
  } = $props()

  const REASONS = ['Venda anotada no papel', 'Sistema fora do ar', 'Sem internet na hora', 'Esqueceu de lançar']
  const OTHER = 'Outro motivo'

  const max = dueDateIso(todayIso(), 1, -1)
  const min = dueDateIso(todayIso(), 1, -BACKDATE_DAYS)

  // svelte-ignore state_referenced_locally
  let date = $state(current?.date ?? max)
  // svelte-ignore state_referenced_locally
  let choice = $state(current ? (REASONS.includes(current.reason) ? current.reason : OTHER) : '')
  // svelte-ignore state_referenced_locally
  let other = $state(current && !REASONS.includes(current.reason) ? current.reason : '')

  const reason = $derived(choice === OTHER ? other.trim() : choice)
  const problem = $derived.by(() => {
    if (!date) return 'Escolha a data da venda.'
    if (date > max) return 'A data precisa ser de um dia que já passou.'
    if (date < min) return `Só dá para lançar até ${BACKDATE_DAYS} dias atrás (${fmtDate(min)}).`
    if (!choice) return 'Escolha o motivo.'
    if (choice === OTHER && reason.length < 3) return 'Escreva o motivo.'
    return ''
  })

  function submit(e: Event) {
    e.preventDefault()
    if (!problem) onpick({ date, reason })
  }
</script>

<Modal title="Venda de outro dia" {onclose} width="440px">
  <form id="backdate" onsubmit={submit}>
    <p class="muted">
      A venda entra com essa data e no caixa daquele dia. Se ele já foi fechado, a conferência é refeita.
      As parcelas do crediário contam a partir dela.
    </p>
    <!-- svelte-ignore a11y_autofocus -->
    <label>Data da venda <input type="date" bind:value={date} {min} {max} autofocus /></label>
    <label>
      Motivo
      <select bind:value={choice}>
        <option value="" disabled>Escolha o motivo</option>
        {#each [...REASONS, OTHER] as r (r)}<option value={r}>{r}</option>{/each}
      </select>
    </label>
    {#if choice === OTHER}
      <!-- svelte-ignore a11y_autofocus -->
      <label>Qual? <input bind:value={other} maxlength="200" autofocus /></label>
    {/if}
    {#if problem && choice}<div class="alert warn">{problem}</div>{/if}
  </form>

  {#snippet footer()}
    {#if current}<button onclick={() => onpick(null)}>Voltar para hoje</button>{/if}
    <button class="primary" type="submit" form="backdate" disabled={!!problem}>Usar esta data</button>
  {/snippet}
</Modal>

<style>
  form {
    display: grid;
    gap: 12px;
  }
  p {
    margin: 0;
    font-size: 13px;
  }
</style>
