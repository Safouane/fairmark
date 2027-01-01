//! Local AI runtime for grading open answers.
//!
//! - Runs the bundled llama-server (llama.cpp, CPU build) as a hidden child process bound to
//!   127.0.0.1 on a random port. The model can be swapped at any time without restarting the app:
//!   starting with another model stops the previous server first.
//! - The child is placed in a Windows job object, so it dies with the app even after a crash
//!   (an orphaned 3 GB process would cripple a 4 GB laptop).
//! - `llm_http` lets the webview call loopback runtimes (llama-server, Ollama) without widening
//!   the app's Content-Security-Policy. Only http://127.0.0.1 and http://localhost are allowed.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

const LOG_LINES: usize = 60;

struct Running {
    child: Child,
    port: u16,
    model_path: String,
    ctx: u32,
    threads: u32,
    server_path: Option<String>,
    log: Arc<Mutex<VecDeque<String>>>,
    #[cfg(windows)]
    _job: job::Job,
}

#[derive(Default)]
pub struct LlmState {
    inner: Mutex<Option<Running>>,
    /// Output of the last server that exited (shown when a model fails to load).
    last_log: Mutex<Vec<String>>,
}

impl LlmState {
    pub fn stop(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut r) = guard.take() {
            let _ = r.child.kill();
            let _ = r.child.wait();
            *self.last_log.lock().unwrap_or_else(|e| e.into_inner()) = r.log.lock().map(|l| l.iter().cloned().collect()).unwrap_or_default();
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStatus {
    running: bool,
    port: Option<u16>,
    model_path: Option<String>,
    exit_code: Option<i32>,
    log: Vec<String>,
}

fn server_exe(app: &AppHandle, custom: Option<String>) -> Result<PathBuf, String> {
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        if c.starts_with("\\\\") || c.starts_with("//") {
            return Err("Network paths are not allowed for the AI runtime".into());
        }
        let p = PathBuf::from(c);
        if !p.is_absolute() {
            return Err("The custom runtime path must be absolute".into());
        }
        // A stronger PC may use a GPU (Vulkan/CUDA) build of llama-server instead of the bundled CPU one.
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
        if name != "llama-server.exe" && name != "llama-server" {
            return Err("The custom runtime must be a llama-server executable".into());
        }
        return if p.is_file() { Ok(p) } else { Err(format!("{} not found", p.display())) };
    }
    let exe = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
    let p = app.path().resource_dir().map_err(|e| e.to_string())?.join("llama").join(exe);
    if p.is_file() {
        Ok(p)
    } else {
        Err("The AI runtime is missing from this installation (resources/llama)".into())
    }
}

fn free_port() -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

/// Arguments for llama-server: one slot (one KV cache, the least RAM), thinking off.
pub fn server_args(model_path: &str, port: u16, ctx: u32, threads: u32) -> Vec<String> {
    let mut a: Vec<String> = vec!["-m".into(), model_path.into(), "--host".into(), "127.0.0.1".into(), "--port".into(), port.to_string()];
    a.extend(["-c".into(), ctx.to_string(), "-t".into(), threads.to_string(), "-np".into(), "1".into(), "--reasoning".into(), "off".into(), "--no-webui".into()]);
    a
}

/// Starts llama-server with the given model (or returns the port if it already runs it).
/// The caller polls `/health` through `llm_http` until the model is loaded.
#[tauri::command]
pub fn llm_start(app: AppHandle, state: State<'_, LlmState>, model_path: String, ctx: u32, threads: u32, server_path: Option<String>) -> Result<u16, String> {
    let model = Path::new(&model_path);
    let is_gguf = model.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("gguf"));
    if !is_gguf || !model.is_file() {
        return Err(format!("Model file not found: {model_path}"));
    }
    let ctx = ctx.clamp(1024, 32768);
    let threads = threads.clamp(1, 64);
    let norm_server = server_path.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    {
        let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
        if let Some(r) = guard.as_mut() {
            let alive = matches!(r.child.try_wait(), Ok(None));
            if alive && r.model_path == model_path && r.ctx == ctx && r.threads == threads && r.server_path == norm_server {
                return Ok(r.port);
            }
        }
    }
    state.stop();

    let exe = server_exe(&app, norm_server.clone())?;
    let port = free_port()?;
    let mut cmd = Command::new(&exe);
    cmd.args(server_args(&model_path, port, ctx, threads)).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir); // the DLLs sit next to the executable
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        // Below-normal priority keeps the app and Windows responsive while a model is grading.
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Cannot start the AI runtime: {e}"))?;
    #[cfg(windows)]
    let job = match job::Job::kill_on_close(&child) {
        Ok(j) => j,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
    };

    let log = Arc::new(Mutex::new(VecDeque::with_capacity(LOG_LINES)));
    if let Some(stderr) = child.stderr.take() {
        let log = log.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Ok(mut l) = log.lock() {
                    if l.len() == LOG_LINES {
                        l.pop_front();
                    }
                    l.push_back(line);
                }
            }
        });
    }
    *state.inner.lock().map_err(|e| e.to_string())? = Some(Running {
        child,
        port,
        model_path,
        ctx,
        threads,
        server_path: norm_server,
        log,
        #[cfg(windows)]
        _job: job,
    });
    Ok(port)
}

#[tauri::command]
pub fn llm_stop(state: State<'_, LlmState>) {
    state.stop();
}

#[tauri::command]
pub fn llm_status(state: State<'_, LlmState>) -> Result<LlmStatus, String> {
    let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
    if let Some(r) = guard.as_mut() {
        let log: Vec<String> = r.log.lock().map(|l| l.iter().cloned().collect()).unwrap_or_default();
        return Ok(match r.child.try_wait() {
            Ok(None) => LlmStatus { running: true, port: Some(r.port), model_path: Some(r.model_path.clone()), exit_code: None, log },
            Ok(Some(code)) => {
                let s = LlmStatus { running: false, port: None, model_path: Some(r.model_path.clone()), exit_code: code.code(), log };
                *guard = None;
                s
            }
            Err(e) => return Err(e.to_string()),
        });
    }
    let log = state.last_log.lock().map(|l| l.clone()).unwrap_or_default();
    Ok(LlmStatus { running: false, port: None, model_path: None, exit_code: None, log })
}

#[derive(Serialize)]
pub struct HttpReply {
    status: u16,
    body: String,
}

pub fn is_loopback(url: &str) -> bool {
    let rest = match url.strip_prefix("http://") {
        Some(r) => r,
        None => return false,
    };
    if rest.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return false;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') || authority.contains('\\') {
        return false;
    }
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if host != "127.0.0.1" && host != "localhost" {
        return false;
    }
    if let Some(p) = port {
        if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
        if p.parse::<u16>().ok().filter(|&n| n > 0).is_none() {
            return false;
        }
    }
    true
}

/// HTTP to a local runtime (llama-server or Ollama). Never leaves the machine.
#[tauri::command]
pub async fn llm_http(method: String, url: String, body: Option<String>, timeout_s: u64) -> Result<HttpReply, String> {
    if !is_loopback(&url) {
        return Err("Only local AI runtimes can be reached".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_connect(Some(Duration::from_secs(3)))
            .timeout_global(Some(Duration::from_secs(timeout_s.clamp(1, 900))))
            .build()
            .into();
        let res = if method.eq_ignore_ascii_case("POST") {
            agent.post(&url).header("content-type", "application/json").send(body.unwrap_or_default())
        } else {
            agent.get(&url).call()
        };
        let mut res = res.map_err(|e| e.to_string())?;
        let status = res.status().as_u16();
        let body = res.body_mut().read_to_string().map_err(|e| e.to_string())?;
        Ok(HttpReply { status, body })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    total_memory: u64,
    available_memory: u64,
    physical_cores: usize,
    logical_cores: usize,
}

/// Memory and CPU, to tell the teacher which models fit this PC.
#[tauri::command]
pub fn system_info() -> SystemInfo {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    let logical = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    SystemInfo {
        total_memory: sys.total_memory(),
        available_memory: sys.available_memory(),
        physical_cores: sysinfo::System::physical_core_count().unwrap_or(logical),
        logical_cores: logical,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFile {
    path: String,
    name: String,
    size: u64,
    sha256: String,
}

/// Hashes a model file, optionally copying it into the app's models folder at the same time
/// (copy when it comes from a USB stick that will be removed).
pub fn hash_model(src: &Path, dest: Option<&Path>) -> Result<ModelFile, String> {
    let is_gguf = src.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("gguf"));
    if !is_gguf {
        return Err("Choose a .gguf model file".into());
    }
    let mut input = std::fs::File::open(src).map_err(|e| format!("Cannot open {}: {e}", src.display()))?;
    let mut magic = [0u8; 4];
    input.read_exact(&mut magic).map_err(|e| e.to_string())?;
    if &magic != b"GGUF" {
        return Err("This file is not a GGUF model".into());
    }
    let tmp = dest.map(|d| d.with_extension("gguf.part"));
    let copy_result = (|| -> Result<(PathBuf, u64, String), String> {
        let mut out = match &tmp {
            Some(t) => Some(std::io::BufWriter::new(std::fs::File::create(t).map_err(|e| e.to_string())?)),
            None => None,
        };
        let mut hasher = Sha256::new();
        hasher.update(magic);
        if let Some(o) = out.as_mut() {
            o.write_all(&magic).map_err(|e| e.to_string())?;
        }
        let mut size = 4u64;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = input.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            if let Some(o) = out.as_mut() {
                o.write_all(&buf[..n]).map_err(|e| format!("Cannot copy the model (disk full?): {e}"))?;
            }
            size += n as u64;
        }
        let final_path = match (out, &tmp, dest) {
            (Some(o), Some(t), Some(d)) => {
                o.into_inner().map_err(|e| e.to_string())?.sync_all().map_err(|e| e.to_string())?;
                if d.exists() {
                    let _ = std::fs::remove_file(d);
                }
                std::fs::rename(t, d).map_err(|e| e.to_string())?;
                d.to_path_buf()
            }
            _ => src.to_path_buf(),
        };
        let sha256 = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        Ok((final_path, size, sha256))
    })();
    match copy_result {
        Ok((final_path, size, sha256)) => {
            let name = final_path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            Ok(ModelFile { path: final_path.to_string_lossy().into_owned(), name, size, sha256 })
        }
        Err(e) => {
            if let Some(t) = &tmp {
                let _ = std::fs::remove_file(t);
            }
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn import_model(app: AppHandle, path: String, copy: bool) -> Result<ModelFile, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    tauri::async_runtime::spawn_blocking(move || {
        let src = PathBuf::from(&path);
        let dest = if copy {
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let name = src.file_name().ok_or("Invalid file name")?;
            let d = dir.join(name);
            if d == src {
                None
            } else {
                Some(d)
            }
        } else {
            None
        };
        hash_model(&src, dest.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// Closing the handle (when the app exits or crashes) kills every process in the job.
    pub struct Job(HANDLE);
    unsafe impl Send for Job {}

    impl Job {
        pub fn kill_on_close(child: &std::process::Child) -> Result<Job, String> {
            unsafe {
                let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if h.is_null() {
                    return Err("CreateJobObject failed".into());
                }
                let job = Job(h);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 || AssignProcessToJobObject(h, child.as_raw_handle() as HANDLE) == 0 {
                    return Err("Cannot attach the AI runtime to the app".into());
                }
                Ok(job)
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_loopback_urls_are_allowed() {
        assert!(is_loopback("http://127.0.0.1:18080/health"));
        assert!(is_loopback("http://localhost:11434/api/tags"));
        assert!(is_loopback("http://127.0.0.1/health"));
        assert!(!is_loopback("https://127.0.0.1/x"));
        assert!(!is_loopback("http://127.0.0.1.evil.com/x"));
        assert!(!is_loopback("http://example.com/?h=127.0.0.1"));
        assert!(!is_loopback("http://192.168.1.10:11434/api/tags"));
        assert!(!is_loopback("http://127.0.0.1:x@evil.com/"));
        assert!(!is_loopback("http://localhost@evil.com/"));
        assert!(!is_loopback("http://127.0.0.1\\@evil.com/"));
        assert!(!is_loopback("http://127.0.0.1:99999/health"));
        assert!(!is_loopback("http://127.0.0.1:/health"));
    }

    #[test]
    fn server_runs_one_slot_without_thinking() {
        let a = server_args("C:/m/x.gguf", 5000, 4096, 4).join(" ");
        assert!(a.contains("--host 127.0.0.1 --port 5000"));
        assert!(a.contains("-np 1 --reasoning off"));
    }

    /// Starts the bundled llama-server exactly as the app does and grades one answer.
    /// Opt-in: `FAIRMARK_TEST_GGUF=<model.gguf> cargo test real_runtime -- --ignored --nocapture`
    #[test]
    #[ignore]
    #[cfg(windows)]
    fn real_runtime_loads_answers_json_and_dies_with_its_job() {
        let model = std::env::var("FAIRMARK_TEST_GGUF").expect("set FAIRMARK_TEST_GGUF");
        let exe = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/llama/llama-server.exe");
        let port = free_port().unwrap();
        let mut child = Command::new(&exe)
            .args(server_args(&model, port, 4096, 4))
            .current_dir(exe.parent().unwrap())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let job = job::Job::kill_on_close(&child).unwrap();
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(300))).build().into();
        let base = format!("http://127.0.0.1:{port}");
        let t0 = std::time::Instant::now();
        loop {
            assert!(t0.elapsed() < Duration::from_secs(240), "model did not load");
            assert!(child.try_wait().unwrap().is_none(), "llama-server exited while loading");
            if agent.get(format!("{base}/health")).call().map(|r| r.status().as_u16() == 200).unwrap_or(false) {
                break;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        eprintln!("loaded in {:?}", t0.elapsed());
        // No chat_template_kwargs here: `--reasoning off` alone must keep thinking models answering directly.
        let body = r#"{"messages":[{"role":"user","content":"Is 7 a prime number? Reply with JSON {\"prime\": true|false}."}],"temperature":0,"max_tokens":60,
            "response_format":{"type":"json_schema","json_schema":{"name":"t","strict":true,"schema":{"type":"object","properties":{"prime":{"type":"boolean"}},"required":["prime"]}}}}"#;
        let t1 = std::time::Instant::now();
        let mut res = agent.post(format!("{base}/v1/chat/completions")).header("content-type", "application/json").send(body).unwrap();
        let reply: serde_json::Value = serde_json::from_str(&res.body_mut().read_to_string().unwrap()).unwrap();
        let content = reply["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string();
        eprintln!("reply in {:?}: {content}", t1.elapsed());
        assert!(content.contains("\"prime\""), "unexpected reply: {reply}");
        drop(job); // closing the job kills the server, as when the app exits or crashes
        let t2 = std::time::Instant::now();
        while child.try_wait().unwrap().is_none() {
            assert!(t2.elapsed() < Duration::from_secs(10), "server survived its job");
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    #[test]
    fn hashes_and_copies_gguf_files_and_refuses_others() {
        let dir = std::env::temp_dir().join(format!("fairmark-llm-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("tiny.gguf");
        std::fs::write(&src, b"GGUF\x03\x00\x00\x00rest-of-model").unwrap();
        let in_place = hash_model(&src, None).unwrap();
        assert_eq!(in_place.size, 21);
        assert_eq!(in_place.path, src.to_string_lossy());
        let dest = dir.join("copy.gguf");
        let copied = hash_model(&src, Some(&dest)).unwrap();
        assert_eq!(copied.sha256, in_place.sha256);
        assert_eq!(std::fs::read(&dest).unwrap(), std::fs::read(&src).unwrap());
        std::fs::write(dir.join("fake.gguf"), b"MZ not a model").unwrap();
        assert!(hash_model(&dir.join("fake.gguf"), None).is_err());
        assert!(hash_model(&dir.join("notes.txt"), None).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
