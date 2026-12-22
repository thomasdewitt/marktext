<template>
  <section class="pref-text-box-item" :class="{ 'ag-underdevelop': disable }">
    <div class="description" style="display: flex; align-items: center">
      <span>{{ description }}:</span>
      <InfoFilled v-if="more" width="16" height="16" @click="handleMoreClick" />
    </div>
    <el-input
      v-model="inputText"
      class="input"
      :class="{ error: invalidInput }"
      :placeholder="defaultValue"
      size="small"
      clearable
      @input="handleInput"
      @focus="focused = true"
      @blur="focused = false"
    >
    </el-input>
    <div v-if="notes" class="notes">
      {{ notes }}
    </div>
  </section>
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { InfoFilled } from '@element-plus/icons-vue'

const props = defineProps({
  description: String,
  notes: String,
  input: String,
  onChange: Function,
  more: String,
  disable: {
    type: Boolean,
    default: false
  },
  defaultValue: {
    type: String,
    default: ''
  },
  emitTime: {
    type: Number,
    default: 800
  },
  regexValidator: {
    type: RegExp,
    default: () => /(.*?)/
  }
})

let inputTimer = null
let waiting = null // what was typed and not reported yet
const inputText = ref(props.input)
const invalidInput = ref(false)
const focused = ref(false)

watch(
  () => props.input,
  (value, oldValue) => {
    // Not under the writer's hands: `a,` is stored as `a`, and is on its way to `a, b`.
    if (value !== oldValue && !focused.value) {
      inputText.value = value
    }
  }
)

const handleMoreClick = () => {
  if (typeof props.more === 'string') {
    window.electron.shell.openExternal(props.more)
  }
}

const handleInput = (value) => {
  const result = props.regexValidator.test(value)
  invalidInput.value = !result

  if (result) {
    if (inputTimer) {
      clearTimeout(inputTimer)
    }

    if (props.emitTime === 0) {
      props.onChange(value)
      return
    }

    waiting = value
    inputTimer = setTimeout(report, props.emitTime)
  }
}

const report = () => {
  clearTimeout(inputTimer)
  inputTimer = null
  if (waiting === null) return
  const value = waiting
  waiting = null
  props.onChange(value)
}

// Going to another page, or closing the window, right after typing keeps it.
onBeforeUnmount(report)
window.addEventListener('beforeunload', report)
onBeforeUnmount(() => window.removeEventListener('beforeunload', report))
</script>

<style>
.pref-text-box-item {
  font-size: 14px;
  user-select: none;
  margin: 20px 0;
  color: var(--editorColor);
  width: 100%;
  & div {
    background: transparent;
    color: var(--editorColor);
    border-color: var(--editorColor10);
  }
  & input.el-input__inner {
    height: 30px;
    background: transparent;
    border: none;
    padding-right: 15px;
    &::placeholder {
      color: var(--editorColor30);
    }
  }
  & .notes {
    margin-top: 10px;
    font-style: italic;
    font-size: 12px;
  }
  & .input {
    width: 100%;
  }
  & .el-input.is-active .el-input__inner,
  & .el-input__inner:focus {
    border-color: var(--themeColor);
  }
  & .el-input__icon,
  & .el-input__inner {
    line-height: 30px;
  }
  & .description {
    margin-bottom: 10px;
  }
  & svg {
    margin-left: 4px;
    cursor: pointer;
    opacity: 0.7;
    color: var(--iconColor);
  }
  & svg:hover {
    color: var(--themeColor);
  }
}
.pref-text-box-item .el-input.error input {
  color: #f56c6c;
}
</style>
