//! The teacher's Ed25519 signing key, kept in Windows Credential Manager (not in the database),
//! so a copied database file does not carry the key that signs dossiers and checkpoints.

#[cfg(windows)]
const TARGET: &str = "Fairmark/teacher-signing-key";

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn read() -> Result<Option<String>, String> {
    read_at(TARGET)
}

#[cfg(windows)]
pub fn write(secret: &str) -> Result<(), String> {
    write_at(TARGET, secret)
}

#[cfg(windows)]
fn read_at(name: &str) -> Result<Option<String>, String> {
    use windows_sys::Win32::Security::Credentials::{CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC};
    let target = wide(name);
    let mut cred: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 {
            return Ok(None); // not found (first run)
        }
        let c = &*cred;
        if c.CredentialBlob.is_null() || c.CredentialBlobSize == 0 {
            CredFree(cred as *const core::ffi::c_void);
            return Ok(None);
        }
        let bytes = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec();
        CredFree(cred as *const core::ffi::c_void);
        String::from_utf8(bytes).map(Some).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
fn write_at(name: &str, secret: &str) -> Result<(), String> {
    use windows_sys::Win32::Security::Credentials::{CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};
    let mut target = wide(name);
    let mut user = wide("fairmark");
    let mut blob = secret.as_bytes().to_vec();
    let cred = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        UserName: user.as_mut_ptr(),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    if unsafe { CredWriteW(&cred, 0) } == 0 {
        return Err("Cannot store the signing key in Windows Credential Manager".into());
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn read() -> Result<Option<String>, String> {
    Err("The signing key store is only implemented on Windows".into())
}

#[cfg(not(windows))]
pub fn write(_secret: &str) -> Result<(), String> {
    Err("The signing key store is only implemented on Windows".into())
}

fn valid(secret: &str) -> bool {
    secret.len() == 64 && secret.bytes().all(|b| b.is_ascii_hexdigit())
}

#[tauri::command]
pub fn teacher_key_get() -> Result<Option<String>, String> {
    Ok(read()?.filter(|s| valid(s)))
}

/// Stores the key once; an existing key is never overwritten (it is committed in the log).
#[tauri::command]
pub fn teacher_key_set(secret: String) -> Result<(), String> {
    if !valid(&secret) {
        return Err("Invalid key".into());
    }
    if read()?.is_some_and(|s| valid(&s)) {
        return Err("A signing key already exists".into());
    }
    write(&secret)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn stores_and_reads_a_secret_in_credential_manager() {
        use windows_sys::Win32::Security::Credentials::{CredDeleteW, CRED_TYPE_GENERIC};
        let name = format!("Fairmark/test-{}", std::process::id());
        assert_eq!(read_at(&name).unwrap(), None);
        let secret = "ab".repeat(32);
        write_at(&name, &secret).unwrap();
        assert_eq!(read_at(&name).unwrap(), Some(secret));
        unsafe { CredDeleteW(wide(&name).as_ptr(), CRED_TYPE_GENERIC, 0) };
        assert_eq!(read_at(&name).unwrap(), None);
        assert!(valid(&"0f".repeat(32)) && !valid("xyz"));
    }
}
