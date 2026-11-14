<script lang="ts">
  let { size = 28 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true">
  <rect width="56" height="56" rx="12" fill="#0F4C5C" />
  <path d="M14 29 L24 38 L42 17" fill="none" stroke="#E09F3E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M12 46 H44" stroke="#F6F7F4" stroke-width="3" stroke-linecap="round" />
</svg>
