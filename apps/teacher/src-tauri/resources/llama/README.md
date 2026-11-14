# Bundled AI runtime (llama.cpp)

The installer ships llama.cpp's `llama-server.exe` (CPU build) and its DLLs from this folder.
The binaries are not stored in git. Fetch the pinned, checksum-verified build with:

```
node tools/fetch-llama.mjs
```

Models (`.gguf`) are never bundled: teachers add them in Settings → AI grading (from a USB
stick or a folder), or use models already installed in Ollama.
