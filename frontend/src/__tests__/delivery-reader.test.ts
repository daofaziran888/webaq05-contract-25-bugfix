// @ts-nocheck
/**
 * 交付件查验页：空交接包不应清掉正在查阅的原件与回传草稿。
 *
 * 验收路径：
 *   1. 在有效交接包打开一份签发件；
 *   2. 从获准的期限段写好回传更正并下载「实际来件」；
 *   3. 误开只有空 copies 的交接包 —— 页面提示原因，但正文、段落选择和草稿都还在；
 *   4. 重新打开原交接包 / 原交付件，仍能继续完成查验与回传，未下载的草稿仍由本人续写。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import DeliveryReaderView from '@/views/DeliveryReaderView.vue'

const issuedAt = '2026-12-01T00:00:00.000Z'

const section = (id: string, text: string) => ({ id, text, format: '正文', scope: '对方可阅' })

const copy = {
  reference: 'HT-041/R1',
  documentId: 'HT-041',
  revision: 'R1',
  counterparty: '北岭设备合作方',
  sections: [
    section('delivery', '验收件周五 16 时交接'),
    section('expiry-note', '验收件周五 16 时交接'),
  ],
  issuedAt,
}

const dispatch = { batch: 'D-041', recipient: '北岭设备合作方', copies: [copy] }
const emptyDispatch = { batch: 'D-EMPTY', recipient: '北岭设备合作方', copies: [] }

function fileOf(value: unknown, name = 'incoming.json'): File {
  return new File([JSON.stringify(value)], name, { type: 'application/json' })
}

async function chooseFile(input: { element: Element; trigger: (event: string) => Promise<void> }, value: unknown) {
  Object.defineProperty(input.element, 'files', { value: [fileOf(value)], configurable: true })
  await input.trigger('change')
  // 读取文件走 FileReader/File.text()，等一个微任务队列清空。
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function flush(wrapper: ReturnType<typeof mount>) {
  await new Promise(resolve => setTimeout(resolve, 0))
  await wrapper.vm.$nextTick()
}

describe('交付件查验：误开空交接包', () => {
  beforeEach(() => {
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:reader')
    globalThis.URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('空交接包只提示原因，保留已打开的签发件正文与回传草稿', async () => {
    const wrapper = mount(DeliveryReaderView)
    const [, dispatchInput] = wrapper.findAll('input[type=file]')

    await chooseFile(dispatchInput, dispatch)
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(false)

    await wrapper.find('select').setValue('HT-041/R1')
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('验收件周五 16 时交接')

    await wrapper.find('[data-testid="reader-section"]').setValue('expiry-note')
    await wrapper.find('[data-testid="reader-replacement"]').setValue('验收期限延到周五')

    const emptyInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(emptyInput, emptyDispatch)
    await flush(wrapper)

    const status = wrapper.findAll('[role=status]').map(node => node.text()).join('\n')
    expect(status).toContain('交接包需要包含 1 至 20 份签发件')
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reader-copy"] h3').text()).toBe('HT-041/R1')
    expect(wrapper.text()).toContain('验收件周五 16 时交接')
    expect((wrapper.find('[data-testid="reader-section"]').element as HTMLSelectElement).value).toBe('expiry-note')
    expect((wrapper.find('[data-testid="reader-replacement"]').element as HTMLTextAreaElement).value).toBe('验收期限延到周五')
  })

  it('空包后仍可从原交接包重新打开原件并完成回传，草稿不丢', async () => {
    const wrapper = mount(DeliveryReaderView)
    const dispatchInput = wrapper.findAll('input[type=file]')[1]

    await chooseFile(dispatchInput, dispatch)
    await flush(wrapper)
    await wrapper.find('select').setValue('HT-041/R1')
    await flush(wrapper)
    await wrapper.find('[data-testid="reader-section"]').setValue('delivery')
    await wrapper.find('[data-testid="reader-replacement"]').setValue('改为周一 10 时交接')

    const emptyInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(emptyInput, emptyDispatch)
    await flush(wrapper)

    // 重新选择原交接包，仍能从批次里打开同一份签发件；同一份草稿还在。
    const reopenedInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(reopenedInput, dispatch)
    await flush(wrapper)
    expect(wrapper.find('select').exists()).toBe(true)
    await wrapper.find('select').setValue('HT-041/R1')
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)
    expect((wrapper.find('[data-testid="reader-section"]').element as HTMLSelectElement).value).toBe('delivery')
    expect((wrapper.find('[data-testid="reader-replacement"]').element as HTMLTextAreaElement).value).toBe('改为周一 10 时交接')

    // 下载实际来件（修订回传）后有明确确认。
    await wrapper.find('form.reply-form').trigger('submit')
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-confirmation"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reader-confirmation"]').text()).toContain('HT-041/R1')
  })

  it('下载实际来件后即有确认；随后误开空包，确认与正文都保留', async () => {
    const wrapper = mount(DeliveryReaderView)
    const dispatchInput = wrapper.findAll('input[type=file]')[1]

    await chooseFile(dispatchInput, dispatch)
    await flush(wrapper)
    await wrapper.find('select').setValue('HT-041/R1')
    await flush(wrapper)
    await wrapper.find('[data-testid="reader-section"]').setValue('expiry-note')
    await wrapper.find('[data-testid="reader-replacement"]').setValue('验收期限延到周五')
    await wrapper.find('form.reply-form').trigger('submit')
    await flush(wrapper)

    // 下载供经办处理的实际来件后页面要有确认。
    expect(wrapper.find('[data-testid="reader-confirmation"]').exists()).toBe(true)
    const confirmText = wrapper.find('[data-testid="reader-confirmation"]').text()
    expect(confirmText).toContain('HT-041/R1')
    expect(confirmText).toContain('expiry-note')

    const emptyInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(emptyInput, emptyDispatch)
    await flush(wrapper)

    // 误开空包：提示原因，但当时那份未确认的下载仍可核回，正文和草稿都还在。
    expect(wrapper.findAll('[role=status]').map(node => node.text()).join('\n')).toContain('1 至 20 份签发件')
    expect(wrapper.find('[data-testid="reader-copy"] h3').text()).toBe('HT-041/R1')
    expect(wrapper.find('[data-testid="reader-confirmation"]').text()).toContain('expiry-note')
    expect((wrapper.find('[data-testid="reader-replacement"]').element as HTMLTextAreaElement).value).toBe('验收期限延到周五')
  })

  it('直接打开交付件后误开空包，保留该原件', async () => {
    const wrapper = mount(DeliveryReaderView)
    const copyInput = wrapper.findAll('input[type=file]')[0]
    await chooseFile(copyInput, copy)
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)

    const emptyInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(emptyInput, emptyDispatch)
    await flush(wrapper)

    expect(wrapper.find('[data-testid="reader-copy"] h3').text()).toBe('HT-041/R1')
    expect(wrapper.findAll('[role=status]').map(node => node.text()).join('\n')).toContain('1 至 20 份签发件')
  })

  it('交付件本身无法读取时也保留当前工作并说明原因', async () => {
    const wrapper = mount(DeliveryReaderView)
    const dispatchInput = wrapper.findAll('input[type=file]')[1]
    await chooseFile(dispatchInput, dispatch)
    await flush(wrapper)
    await wrapper.find('select').setValue('HT-041/R1')
    await flush(wrapper)
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)

    const bad = wrapper.findAll('input[type=file]')[0]
    Object.defineProperty(bad.element, 'files', {
      value: [new File(['not json'], 'bad.json', { type: 'application/json' })],
      configurable: true,
    })
    await bad.trigger('change')
    await flush(wrapper)

    const status = wrapper.findAll('[role=status]').map(node => node.text()).join('\n')
    expect(status).toContain('JSON')
    expect(wrapper.find('[data-testid="reader-copy"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="reader-copy"] h3').text()).toBe('HT-041/R1')
  })
})
