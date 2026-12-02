<template>
  <transition name="assembly-fade">
    <div v-if="notice" :class="['assembly-toast', notice.kind]">
      {{ notice.text }}
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { useMqttDataStore } from '@/store/modules/mqtt_data'

const store = useMqttDataStore()
const notice = computed(() => store.assemblyNotice)
</script>

<style scoped>
.assembly-toast {
  position: fixed;
  left: 50%;
  top: 26%;
  transform: translateX(-50%);
  z-index: 400;
  min-width: 360px;
  padding: 18px 44px;
  border-radius: 12px;
  text-align: center;
  font: 700 30px/1.2 'Microsoft YaHei', 'Segoe UI', sans-serif;
  letter-spacing: 3px;
  pointer-events: none;
  backdrop-filter: blur(4px);
  opacity: 0.82;
}
.assembly-toast.ok {
  color: #7dffb2;
  background: rgba(10, 60, 34, 0.72);
  border: 1px solid rgba(125, 255, 178, 0.55);
  text-shadow: 0 0 18px rgba(60, 255, 160, 0.55);
}
.assembly-toast.fail {
  color: #ff8f8f;
  background: rgba(70, 14, 14, 0.72);
  border: 1px solid rgba(255, 120, 120, 0.55);
  text-shadow: 0 0 18px rgba(255, 70, 70, 0.5);
}
.assembly-fade-enter-active,
.assembly-fade-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}
.assembly-fade-enter-from,
.assembly-fade-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(-12px);
}
</style>
