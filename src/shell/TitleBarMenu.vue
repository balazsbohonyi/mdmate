<script setup lang="ts">
import { Menu } from '@lucide/vue'
import { watch } from 'vue'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import HoverHint from '@/components/HoverHint.vue'
import { keepQuestionFocus } from '@/components/questionKeys'
import type { MenuEntry } from './menuEntries'
import { menuOpen, openedByButton, returnFocus, wasOpenedByKey } from './menuState'

defineProps<{ entries: readonly MenuEntry[] }>()
const emit = defineEmits<{ select: [id: string]; open: [] }>()

function opened(open: boolean): void {
  menuOpen.value = open
  if (open) openedByButton()
}

// The entries are made fresh whenever the menu opens, by the button or by the shortcut.
watch(menuOpen, (open) => {
  if (open) emit('open')
})

/** A menu opened with the shortcut hands the focus back to where it was; a question bar it asked keeps it. */
function closed(event: Event): void {
  keepQuestionFocus(event)
  if (event.defaultPrevented || !wasOpenedByKey()) return
  event.preventDefault()
  returnFocus()
}
</script>

<template>
  <DropdownMenu
    :open="menuOpen"
    @update:open="opened"
  >
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        aria-label="Menu"
        class="flex w-titlebar shrink-0 items-center justify-center text-titlebar-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground"
      >
        <Menu
          class="size-4"
          :stroke-width="1.5"
        />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="start"
      :side-offset="0"
      class="min-w-64"
      @close-auto-focus="closed"
    >
      <template
        v-for="(entry, index) in entries"
        :key="entry.kind === 'item' ? entry.id : `${entry.kind}-${index}`"
      >
        <DropdownMenuSeparator v-if="entry.kind === 'separator'" />
        <DropdownMenuSub v-else-if="entry.kind === 'submenu'">
          <DropdownMenuSubTrigger class="whitespace-nowrap">
            {{ entry.label }}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="max-w-96 min-w-56">
            <template
              v-for="(item, at) in entry.items"
              :key="item.kind === 'item' ? item.id : `${item.kind}-${at}`"
            >
              <DropdownMenuSeparator v-if="item.kind === 'separator'" />
              <DropdownMenuLabel v-else-if="item.kind === 'heading'">
                {{ item.label }}
              </DropdownMenuLabel>
              <HoverHint
                v-else
                :text="item.detail ? `${item.detail}/${item.label}` : item.label"
                side="right"
              >
                <DropdownMenuItem
                  class="whitespace-nowrap"
                  :disabled="item.disabled ?? false"
                  @select="emit('select', item.id)"
                >
                  <span class="max-w-64 shrink-0 truncate">{{ item.label }}</span>
                  <span
                    v-if="item.detail"
                    class="relative top-[0.75px] ml-auto min-w-0 truncate pl-3 text-xs text-muted-foreground"
                  >
                    {{ item.detail }}
                  </span>
                </DropdownMenuItem>
              </HoverHint>
            </template>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          v-else
          class="whitespace-nowrap"
          :disabled="entry.disabled ?? false"
          @select="emit('select', entry.id)"
        >
          {{ entry.label }}
          <DropdownMenuShortcut v-if="entry.shortcut || entry.state !== undefined">
            <span
              v-if="entry.state !== undefined"
              data-menu-state
              :class="entry.state ? 'font-medium text-foreground' : ''"
              >{{ entry.state ? 'On' : 'Off' }}</span
            >
            <template v-if="entry.shortcut"
              ><template v-if="entry.state !== undefined">&nbsp;&nbsp;</template
              >{{ entry.shortcut }}</template
            >
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
