<script setup lang="ts">
import type { ChatPoll, ChatPollVote } from '@ordynariat/shared'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSeparator } from 'quasar'
import { computed, ref } from 'vue'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    poll: ChatPoll
    votes: ChatPollVote[]
    currentUserId: string
    mine?: boolean
    userNames?: Record<string, string>
  }>(),
  { mine: false, userNames: () => ({}) },
)

const emit = defineEmits<{
  (e: 'vote', optionId: string): void
}>()

const { t } = useChatText()
const showVotes = ref(false)

const countByOption = computed(() => {
  const counts = new Map<string, number>()
  for (const v of props.votes) {
    counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1)
  }
  return counts
})

const myVotedIds = computed(() => {
  const set = new Set<string>()
  for (const v of props.votes) {
    if (v.user === props.currentUserId) {
      set.add(v.optionId)
    }
  }
  return set
})

const totalVotes = computed(() => props.votes.length)

const votersByOption = computed(() => {
  const map = new Map<string, string[]>()
  for (const v of props.votes) {
    const name = props.userNames[v.user] || 'Uczestnik'
    const list = map.get(v.optionId) ?? []
    list.push(name)
    map.set(v.optionId, list)
  }
  return map
})

const votersFor = (optionId: string): string[] => votersByOption.value.get(optionId) ?? []

const maxVotes = computed(() => {
  let max = 0
  for (const opt of props.poll.options) {
    const c = countByOption.value.get(opt.id) ?? 0
    if (c > max) max = c
  }
  return max
})

const countFor = (optionId: string): number => countByOption.value.get(optionId) ?? 0
const isSelected = (optionId: string): boolean => myVotedIds.value.has(optionId)
const barWidthPct = (optionId: string): number =>
  maxVotes.value <= 0 ? 0 : Math.round((countFor(optionId) / maxVotes.value) * 100)
const sharePct = (optionId: string): number =>
  totalVotes.value <= 0 ? 0 : Math.round((countFor(optionId) / totalVotes.value) * 100)
</script>

<template>
  <div class="chat-poll-card" :class="mine ? 'chat-poll-card--mine' : 'chat-poll-card--other'">
    <div class="chat-poll-question">{{ poll.question }}</div>

    <div class="chat-poll-options">
      <button
        v-for="opt in poll.options"
        :key="opt.id"
        type="button"
        class="chat-poll-option"
        data-testid="poll-option"
        :aria-pressed="isSelected(opt.id) ? 'true' : 'false'"
        @click.stop="emit('vote', opt.id)"
      >
        <div class="chat-poll-option-row">
          <span class="chat-poll-radio" :class="{ 'chat-poll-radio--checked': isSelected(opt.id) }">
            <QIcon v-if="isSelected(opt.id)" name="mdi-check" size="13px" />
          </span>
          <span class="chat-poll-label">{{ opt.label }}</span>
          <span class="chat-poll-count">{{ countFor(opt.id) }}</span>
        </div>
        <div class="chat-poll-bar-track">
          <div
            class="chat-poll-bar-fill"
            data-testid="poll-bar-fill"
            :style="{ width: `${barWidthPct(opt.id)}%` }"
          />
        </div>
      </button>
    </div>

    <QSeparator class="chat-poll-sep" />

    <QBtn
      unelevated
      color="primary"
      text-color="white"
      rounded
      no-caps
      dense
      class="full-width chat-poll-votes-btn"
      data-testid="poll-view-votes"
      :label="t('chat.poll.viewVotes', 'Zobacz głosy')"
      @click.stop="showVotes = true"
    />

    <QDialog v-model="showVotes">
      <QCard class="chat-poll-dialog">
        <QCardSection class="q-pb-xs">
          <div class="text-subtitle1 text-weight-bold">{{ poll.question }}</div>
          <div class="text-caption chat-poll-dialog-sub">
            {{ t('chat.poll.votesTitle', 'Głosy w ankiecie') }} ·
            {{ t('chat.poll.totalVotes', 'Łącznie głosów: {count}', { count: totalVotes }) }}
          </div>
        </QCardSection>

        <QSeparator />

        <QCardSection class="q-gutter-sm">
          <div v-if="totalVotes === 0" class="text-body2 q-py-sm">
            {{ t('chat.poll.noVotes', 'Brak głosów') }}
          </div>
          <div v-for="opt in poll.options" :key="opt.id" class="chat-poll-dialog-opt">
            <div class="row items-center justify-between text-body2">
              <span class="text-weight-medium">{{ opt.label }}</span>
              <span>{{ countFor(opt.id) }} ({{ sharePct(opt.id) }}%)</span>
            </div>
            <div class="chat-poll-bar-track chat-poll-bar-track--dialog q-mt-xs">
              <div class="chat-poll-bar-fill" :style="{ width: `${sharePct(opt.id)}%` }" />
            </div>
            <div class="chat-poll-voters" data-testid="poll-voters">
              {{
                votersFor(opt.id).length
                  ? votersFor(opt.id).join(', ')
                  : t('chat.poll.noVotes', 'Brak głosów')
              }}
            </div>
          </div>
        </QCardSection>

        <QCardActions align="right">
          <QBtn flat no-caps :label="t('common.close', 'Zamknij')" @click="showVotes = false" />
        </QCardActions>
      </QCard>
    </QDialog>
  </div>
</template>

<style scoped>
.chat-poll-card {
  min-width: 220px;
  max-width: 320px;
  padding-top: 2px;
}

.chat-poll-voters {
  margin-top: 4px;
  font-size: 0.76rem;
  color: var(--q-chat-meta);
  line-height: 1.35;
}

.chat-poll-votes-btn {
  font-weight: 600;
  min-height: 34px;
}

.chat-poll-question {
  font-weight: 600;
  font-size: 0.88rem;
  line-height: 1.3;
  margin-bottom: 8px;
}

.chat-poll-options {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-poll-option {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  min-height: 44px;
  padding: 4px 2px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.chat-poll-option-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-poll-radio {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  border: 2px solid currentColor;
  opacity: 0.7;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.chat-poll-radio--checked {
  opacity: 1;
  border-color: var(--q-chat-poll-fill);
  background: var(--q-chat-poll-fill);
  color: var(--q-chat-bubble-out-text);
}

.chat-poll-card--mine .chat-poll-radio--checked {
  border-color: var(--q-chat-poll-fill-out);
  background: var(--q-chat-poll-fill-out);
  color: var(--q-chat-bubble-out);
}

.chat-poll-label {
  flex: 1 1 auto;
  font-size: 0.84rem;
  line-height: 1.3;
  word-break: break-word;
}

.chat-poll-count {
  font-size: 0.78rem;
  font-weight: 600;
  opacity: 0.9;
  flex-shrink: 0;
}

.chat-poll-bar-track {
  height: 6px;
  border-radius: 999px;
  background: var(--q-chat-poll-track);
  overflow: hidden;
  margin-left: 30px;
  width: calc(100% - 30px);
}

.chat-poll-card--mine .chat-poll-bar-track {
  background: var(--q-chat-poll-track-out);
}

.chat-poll-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--q-chat-poll-fill);
  transition: width 180ms ease;
}

.chat-poll-card--mine .chat-poll-bar-fill {
  background: var(--q-chat-poll-fill-out);
}

.chat-poll-sep {
  margin-top: 8px;
  margin-bottom: 4px;
  opacity: 0.25;
}

.chat-poll-votes-btn {
  min-height: 38px;
  font-weight: 600;
  font-size: 0.88rem;
}

.chat-poll-dialog {
  min-width: 300px;
  max-width: 92vw;
}

.chat-poll-dialog-sub {
  color: var(--q-chat-meta);
}

.chat-poll-bar-track--dialog {
  margin-left: 0;
  width: 100%;
  background: var(--q-chat-poll-track);
}
</style>
