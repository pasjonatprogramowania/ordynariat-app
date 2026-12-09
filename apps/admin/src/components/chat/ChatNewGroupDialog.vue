<script setup lang="ts">
/**
 * Dialog "Nowy czat grupy" dla sztabu (admin/opiekun).
 * Wybiera grupe pielgrzymki i zaklada dla niej pokoj czatu (endpoint
 * /api/ordynariat/chat/rooms); istniejacy pokoj jest po prostu otwierany.
 */
import { adminRepos } from '@/stores/adminSession'
import { useAdminChatStore } from '@/stores/chat'
import { useAdminContextStore } from '@/stores/adminContext'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QInput,
  QList,
  QSpinner,
} from 'quasar'
import { useI18n } from 'vue-i18n'
import { ref, watch } from 'vue'

const { t } = useI18n()
const context = useAdminContextStore()
const chat = useAdminChatStore()

const model = defineModel<boolean>({ default: false })
const emit = defineEmits<{ (e: 'openRoom', roomId: string): void }>()

interface GroupRow {
  id: string
  name: string
}

const groups = ref<GroupRow[]>([])
const loading = ref(false)
const busyId = ref('')
const error = ref('')
/** Nowa podgrupa (ADR-0053) — admin i opiekun pielgrzymki. */
const newName = ref('')
const creating = ref(false)

const load = async (): Promise<void> => {
  const pid = context.activeId
  if (!pid) return
  loading.value = true
  error.value = ''
  try {
    const page = await adminRepos.groups.listPage(pid, { perPage: 200 })
    if (!page.ok) {
      error.value = page.error.message || t('common.error')
      return
    }
    groups.value = page.data.items.map((g) => ({ id: g.id, name: g.name }))
  } finally {
    loading.value = false
  }
}

watch(model, (open) => {
  if (open) void load()
})

const create = async (group: GroupRow): Promise<void> => {
  busyId.value = group.id
  error.value = ''
  try {
    const room = await chat.openGroupRoom?.(group.id)
    if (!room) {
      error.value = t('chat.group.createFailed', 'Nie udało się utworzyć czatu grupy.')
      return
    }
    model.value = false
    emit('openRoom', room.id)
  } finally {
    busyId.value = ''
  }
}

/** Zakłada nową podgrupę w pielgrzymce i od razu otwiera jej czat. */
const createNewGroup = async (): Promise<void> => {
  const name = newName.value.trim()
  const pid = context.activeId
  if (name.length < 2 || !pid || creating.value) {
    if (name.length < 2) error.value = t('chat.group.nameRequired', 'Podaj nazwę podgrupy.')
    return
  }
  creating.value = true
  error.value = ''
  try {
    const res = await chat.createGroup?.(pid, name)
    if (!res || !res.ok) {
      error.value =
        res && !res.ok && res.error?.message
          ? res.error.message
          : t('chat.group.createFailed', 'Nie udało się utworzyć czatu grupy.')
      return
    }
    newName.value = ''
    await create({ id: res.data.id, name: res.data.name })
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <q-dialog v-model="model" data-testid="admin-chat-new-group">
    <q-card style="width: min(94vw, 480px)">
      <q-card-section>
        <div class="text-h6">{{ t('chat.group.newTitle', 'Nowy czat grupy') }}</div>
        <div class="text-caption text-grey-7">
          {{
            t(
              'chat.group.newHint',
              'Wybierz grupę - czat zostanie utworzony lub otwarty, a grupa zobaczy go w aplikacji.',
            )
          }}
        </div>
      </q-card-section>

      <q-card-section>
        <q-banner v-if="error" dense class="bg-negative text-white q-mb-sm">{{ error }}</q-banner>
        <div class="row items-center no-wrap q-gutter-x-sm q-mb-md">
          <QInput
            v-model="newName"
            outlined
            dense
            class="col"
            :label="t('chat.group.newName', 'Nazwa nowej podgrupy')"
            input-style="font-size:max(16px, var(--fs-md));"
            data-testid="admin-chat-group-new-name"
          />
          <QBtn
            color="primary"
            unelevated
            no-caps
            rounded
            :label="t('chat.group.create', 'Utwórz')"
            :loading="creating"
            :disable="newName.trim().length < 2"
            data-testid="admin-chat-group-create"
            @click="createNewGroup"
          />
        </div>
        <div v-if="loading" class="row justify-center q-pa-lg">
          <q-spinner color="primary" size="32px" />
        </div>
        <q-list v-else separator>
          <q-item
            v-for="group in groups"
            :key="group.id"
            clickable
            :data-testid="`admin-chat-group-${group.id}`"
            @click="create(group)"
          >
            <q-item-section avatar><q-icon name="mdi-account-group-outline" /></q-item-section>
            <q-item-section>{{ group.name }}</q-item-section>
            <q-item-section side>
              <q-spinner v-if="busyId === group.id" color="primary" size="18px" />
            </q-item-section>
          </q-item>
          <q-item v-if="!loading && !groups.length">
            <q-item-section class="text-grey-7">
              {{ t('chat.group.none', 'Brak grup w tej pielgrzymce.') }}
            </q-item-section>
          </q-item>
        </q-list>
      </q-card-section>

      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.close')" @click="model = false" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
