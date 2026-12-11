<template>
  <section class="page">
    <div class="page-head"><h2>交付件查验</h2></div>
    <label>选择合同交付件 <input type="file" accept="application/json,.json" @change="openCopy" /></label>
    <label class="reader-field">选择合同交接包 <input type="file" accept="application/json,.json" @change="openDispatch" /></label>
    <label v-if="bundle.length" class="reader-field">交接包内的签发件
      <select v-model="reference" @change="selectDispatchCopy">
        <option value="">请选择签发件</option>
        <option v-for="item in bundle" :key="item.reference" :value="item.reference">{{ item.reference }}</option>
      </select>
    </label>
    <p v-if="message || confirmation" role="status" data-testid="reader-status">
      <span v-if="message">{{ message }}</span>
      <span v-if="confirmation" class="reader-confirmation" data-testid="reader-confirmation">{{ confirmation }}</span>
    </p>
    <article v-if="copy" aria-label="收到的交付件" data-testid="reader-copy">
      <h3>{{ copy.reference }}</h3>
      <p>交付对象 {{ copy.counterparty }}</p>
      <ContractSections :sections="copy.sections" />
      <button class="btn primary" type="button" :disabled="busy" @click="confirm">下载收件回执</button>
      <form class="reply-form" @submit.prevent="returnEdit">
        <h4>回传修订</h4>
        <label>拟修改段落
          <select v-model="sectionId" data-testid="reader-section" required>
            <option value="">请选择段落</option>
            <option v-for="section in copy.sections" :key="section.id" :value="section.id">{{ section.id }}</option>
          </select>
        </label>
        <label>拟改正文 <textarea v-model="replacement" data-testid="reader-replacement" rows="3" required maxlength="2000" /></label>
        <button class="btn" type="submit" :disabled="busy">下载修订回传</button>
      </form>
    </article>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import ContractSections from '@/components/ContractSections.vue'
import { downloadJson, makeReceipt, makeReturnedEdit, readCopy, readDispatchFile } from '@/domain/material-circulation'
import type { Copy } from '@/domain/material-circulation'

const copy = ref<Copy | null>(null)
const message = ref('')
const confirmation = ref('')
const bundle = ref<Copy[]>([])
const reference = ref('')
const busy = ref(false)
const sectionId = ref('')
const replacement = ref('')
let selection = 0

// 同一份签发件（编号与正文都相同）的回传草稿按件留存：
// 误开空包、重新打开原件或再次选中同一份时，本人可以接着写未发送的草稿。
const drafts = new Map<string, { sectionId: string; replacement: string }>()

function copyKey(value: Copy | null): string {
  return value ? `${value.reference}|${JSON.stringify(value.sections)}` : ''
}

function stashDraft() {
  if (!copy.value) return
  drafts.set(copyKey(copy.value), { sectionId: sectionId.value, replacement: replacement.value })
}

function showCopy(next: Copy | null) {
  stashDraft()
  copy.value = next
  const draft = next ? drafts.get(copyKey(next)) : undefined
  sectionId.value = draft?.sectionId ?? ''
  replacement.value = draft?.replacement ?? ''
}

function selectDispatchCopy() {
  selection++
  const selected = bundle.value.find(item => item.reference === reference.value) ?? null
  if (!selected) {
    stashDraft()
    copy.value = null
    sectionId.value = ''
    replacement.value = ''
    confirmation.value = ''
    return
  }
  showCopy(selected)
  confirmation.value = ''
  message.value = `已从交接包打开 ${selected.reference}。`
}

async function openDispatch(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  target.value = ''
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('交接包超过 2 MiB')
    const received = readDispatchFile(await file.text())
    if (request !== selection) return
    // 只有确认交接包有效后才替换当前交接批次；无效或空交接包保留正在查阅的原件与回传草稿。
    stashDraft()
    bundle.value = received.copies
    reference.value = ''
    copy.value = null
    sectionId.value = ''
    replacement.value = ''
    confirmation.value = ''
    message.value = `交接批次 ${received.batch}：${received.copies.length} 份签发件。请从下方选择要查阅的签发件。`
  } catch (error) {
    if (request === selection) {
      const reason = error instanceof Error ? error.message : '交接包无法打开'
      message.value = copy.value
        ? `${reason}。当前查阅的 ${copy.value.reference} 及已填回传内容已保留，可重新选择有效交接包或原件。`
        : `${reason}。请重新选择有效交接包或直接打开交付件。`
    }
  }
}

async function openCopy(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  const request = ++selection
  target.value = ''
  try {
    if (file.size > 256 * 1024) throw new Error('交付件文件超过 256 KiB')
    const received = readCopy(await file.text())
    if (request !== selection) return
    showCopy(received)
    confirmation.value = ''
    bundle.value = []
    reference.value = ''
    message.value = `已打开交付件 ${received.reference}。`
  } catch (error) {
    if (request === selection) {
      const reason = error instanceof Error ? error.message : '交付件无法读取'
      message.value = copy.value
        ? `${reason}。当前查阅的 ${copy.value.reference} 及已填回传内容已保留，可重新选择有效交付件或交接包。`
        : `${reason}。请重新选择有效交付件或交接包。`
    }
  }
}

async function confirm() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const receipt = await makeReceipt(selected)
    if (request === selection) {
      downloadJson(receipt, `${selected.documentId}-${selected.revision}-receipt.json`)
      message.value = '收件回执已生成。'
      confirmation.value = `已下载 ${selected.reference} 的收件回执，经办可据此核对该来件。`
    }
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '收件回执无法生成'
  } finally {
    busy.value = false
  }
}
async function returnEdit() {
  const selected = copy.value
  if (!selected || busy.value) return
  const request = selection
  busy.value = true
  try {
    const edit = await makeReturnedEdit(selected, sectionId.value, replacement.value)
    if (request === selection) {
      downloadJson(edit, `${selected.documentId}-${selected.revision}-edit.json`)
      message.value = '修订回传已生成。'
      confirmation.value = `已下载 ${selected.reference} 的修订回传：${edit.sectionId}。经办可载入原签发件核对此件。`
    }
  } catch (error) {
    if (request === selection) message.value = error instanceof Error ? error.message : '修订回传无法生成'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.reader-field { display: block; margin-block: .65rem; }
.reply-form { margin-block: 1rem; }
.reply-form label { display: grid; gap: .35rem; max-width: 40rem; margin-block: .65rem; }
.reply-form textarea, .reply-form select { font: inherit; padding: .4rem; }
.reader-confirmation { display: block; margin-block: .4rem 0; padding: .6rem .8rem; border-left: 3px solid #2f6b52; background: #eef5ee; color: #1c3b2d; }
</style>
