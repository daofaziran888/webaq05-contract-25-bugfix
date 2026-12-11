// @ts-nocheck
/**
 * 合同材料流转：空包后重开原件、后续开审的边界。
 *
 * 验收要求：
 *  - 同一份签发件的正文与回传草稿不因误开空包丢失（见 delivery-reader.test.ts）。
 *  - 原来件已用于开审时，不能再替新件开另一个审阅。
 *  - 新件只能选择获准交付段；旧内部说明、旧收件回执均不能随件过去。
 *  - 失败操作须说明原因，已有工作仍可打开。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import {
  createRevisedPacket,
  holdForReplacement,
  issue,
  loadDocket,
  makeReceipt,
  makeReturnedEdit,
  packetKey,
  recordReceipt,
  register,
  saveReturnedEdit,
  updateDocket,
} from '@/domain/material-circulation'

const issuedAt = '2026-12-01T00:00:00.000Z'

function sample(revision = 'R1') {
  return {
    documentId: 'HT-041',
    revision,
    counterparty: '北岭设备合作方',
    sections: [
      { id: 'delivery', text: '验收件周五 16 时交接', format: '重点', scope: '对方可阅' },
      { id: 'expiry-note', text: '验收件周五 16 时交接', format: '正文', scope: '对方可阅' },
      { id: 'legal-note', text: '经办律师另行确认备用验收人', format: '强调', scope: '仅供经办' },
    ],
  }
}

function seedDocket(storage: Storage, revisions = ['R1']) {
  for (const revision of revisions) {
    const packet = sample(revision)
    updateDocket(storage, docket => {
      register(docket, packet)
      issue(docket, packetKey(packet), issuedAt)
    })
  }
}

async function editFor(storage: Storage, reference: string, sectionId: string, replacement: string) {
  const docket = loadDocket(storage)
  const copy = docket.deliveries.find(item => item.copy.reference === reference)!.copy
  // 与收件人下载的实际来件一致：先按交付件生成带摘要的回传，再登记。
  const edit = await makeReturnedEdit(copy, sectionId, replacement)
  updateDocket(storage, inner => saveReturnedEdit(inner, edit))
  return edit
}

describe('办理回传后的后续开审', () => {
  beforeEach(() => localStorage.clear())

  it('新件只含获准交付段：旧内部说明不随件过去', async () => {
    seedDocket(localStorage)
    const edit = await editFor(localStorage, 'HT-041/R1', 'expiry-note', '验收期限延到周五 17 时')
    updateDocket(localStorage, docket => {
      expect(() => createRevisedPacket(docket, edit, 'R2')).not.toThrow()
    })
    const docket = loadDocket(localStorage)
    const next = docket.reviews.find(item => packetKey(item.packet) === 'HT-041/R2')!
    const ids = next.packet.sections.map(section => section.id)
    expect(ids).toContain('delivery')
    expect(ids).toContain('expiry-note')
    expect(ids).not.toContain('legal-note')
    expect(next.packet.sections.every(section => section.scope === '对方可阅')).toBe(true)
    expect(next.packet.sections.find(section => section.id === 'expiry-note')!.text).toBe('验收期限延到周五 17 时')
  })

  it('原来件已用于开审时，不能再替新件开另一个审阅并说明原因', async () => {
    seedDocket(localStorage)
    const first = await editFor(localStorage, 'HT-041/R1', 'delivery', '改为周一 10 时交接')
    const second = await editFor(localStorage, 'HT-041/R1', 'expiry-note', '验收期限延到周五 17 时')
    updateDocket(localStorage, docket => createRevisedPacket(docket, first, 'R2'))
    updateDocket(localStorage, docket => {
      expect(() => createRevisedPacket(docket, second, 'R3')).toThrow(/原来件已用于开审/)
    })
    // 失败后原来的后续版本仍在，可重新打开。
    const docket = loadDocket(localStorage)
    expect(docket.reviews.some(item => packetKey(item.packet) === 'HT-041/R2')).toBe(true)
    expect(docket.reviews.some(item => packetKey(item.packet) === 'HT-041/R3')).toBe(false)
  })

  it('同一份回传重复开审返回原后续版本而不是再开一个', async () => {
    seedDocket(localStorage)
    const edit = await editFor(localStorage, 'HT-041/R1', 'delivery', '改为周一 10 时交接')
    let first = ''
    updateDocket(localStorage, docket => { first = createRevisedPacket(docket, edit, 'R2') })
    let again = ''
    updateDocket(localStorage, docket => { again = createRevisedPacket(docket, edit, 'R9') })
    expect(again).toBe(first)
    const docket = loadDocket(localStorage)
    expect(docket.reviews.filter(item => item.packet.documentId === 'HT-041')).toHaveLength(2)
  })

  it('内部说明段不能作为开审依据', async () => {
    seedDocket(localStorage)
    const docket = loadDocket(localStorage)
    const copy = docket.deliveries[0].copy
    // 构造一个直接指向内部段的回传（实际回传文件会先被 verifyReturnedEdit 拒绝，这里验证开审侧的兜底）。
    const forged = { reference: copy.reference, copyDigest: 'x', sectionId: 'legal-note', replacement: '新内部说明' }
    updateDocket(localStorage, inner => saveReturnedEdit(inner, forged))
    updateDocket(localStorage, inner => {
      expect(() => createRevisedPacket(inner, forged, 'R2')).toThrow(/获准交付/)
    })
  })

  it('已归档件的回执不能随新件过去，新件没有旧回执', async () => {
    seedDocket(localStorage)
    const docket = loadDocket(localStorage)
    const copy = docket.deliveries[0].copy
    const receipt = await makeReceipt(copy)
    updateDocket(localStorage, inner => recordReceipt(inner, receipt))
    const edit = await editFor(localStorage, 'HT-041/R1', 'delivery', '改为周一 10 时交接')
    updateDocket(localStorage, inner => createRevisedPacket(inner, edit, 'R2'))

    const after = loadDocket(localStorage)
    const next = after.reviews.find(item => packetKey(item.packet) === 'HT-041/R2')!
    expect(next).not.toHaveProperty('receipt')
    expect(next.state).toBe('待审阅')
    // 旧签发件的回执仍只挂在原交付件上。
    expect(after.deliveries.filter(item => item.receipt)).toHaveLength(1)
    expect(after.deliveries.find(item => item.receipt)!.copy.reference).toBe('HT-041/R1')
  })

  it('可先把旧案标为等待补发件的当班核对，旧件只保留自身办理事实', () => {
    seedDocket(localStorage)
    updateDocket(localStorage, docket => holdForReplacement(docket, 'HT-041/R1', '补发件移动有效期限，待当班核对'))
    const held = loadDocket(localStorage).reviews.find(item => packetKey(item.packet) === 'HT-041/R1')!
    expect(held.state).toBe('等待补发件')
    expect(held.reason).toContain('当班核对')
    // 在等待态下不能再凭旧件开审。
    updateDocket(localStorage, docket => {
      expect(() => createRevisedPacket(docket, { reference: 'HT-041/R1', copyDigest: 'x', sectionId: 'delivery', replacement: 'x' }, 'R2'))
        .toThrow()
    })
  })
})
