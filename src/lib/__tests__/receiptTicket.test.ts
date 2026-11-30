import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import type { Receipt } from '../api'
import { receiptTicket } from '../printer'
import type { Settings } from '../settings'

const settings = { paperColumns: 48 } as Settings
const receipt: Receipt = {
  id: 'r1',
  code: '42',
  status: 'active',
  total: 80,
  principal: 75,
  surcharge: 5,
  surcharge_waived: 0,
  discount: 0,
  change: 0,
  methods: [{ type: 'pix', amount: 80 }],
  public_url: null,
  whatsapp_message: null,
  installments: [],
  created_at: '2026-10-05T14:30:00-03:00',
}
const store = { company: 'Loja Teste', operator: 'Ana', customer: 'Carla Souza' }
const text = (bytes: number[]) => String.fromCharCode(...bytes)
/** ESC p: pulso da gaveta. */
const kicksDrawer = (bytes: number[]) => bytes.some((b, i) => b === 0x1b && bytes[i + 1] === 0x70)

describe('cupom de recebimento', () => {
  it('o original não leva a marca de 2ª via', () => {
    const out = text(receiptTicket(settings, receipt, store))
    expect(out).toContain('RECEBIMENTO #42')
    expect(out).not.toContain('2a VIA')
  })

  it('a reimpressão sai marcada com a data e sem abrir a gaveta', () => {
    const bytes = receiptTicket(settings, receipt, { ...store, secondCopy: new Date(2026, 10, 30, 9, 15) })
    const out = text(bytes)
    expect(out).toContain('*** 2a VIA ***')
    expect(out).toContain('Reimpresso em 30/11/2026')
    expect(out).toContain('RECEBIMENTO #42')
    expect(kicksDrawer(bytes)).toBe(false)
  })

  it('o original abre a gaveta quando pedido', () => {
    expect(kicksDrawer(receiptTicket(settings, receipt, store, true))).toBe(true)
  })
})
