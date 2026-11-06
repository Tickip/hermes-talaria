<script lang="ts">
  import { app } from './app.svelte'

  let username = $state('')
  let password = $state('')
  let provider = $state('')
  let busy = $state(false)
  let error = $state('')

  $effect(() => {
    if (!provider && app.providers.length) provider = app.providers[0].name
  })

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    if (!provider) {
      error = 'This Hermes has no password sign-in configured.'
      return
    }
    busy = true
    error = ''
    try {
      await app.login(provider, username, password)
    } catch (err) {
      error = (err as Error).message
    } finally {
      busy = false
    }
  }
</script>

<form class="login" onsubmit={submit}>
  <img src="./icon.svg" alt="" width="56" height="56" />
  <h1>Talaria</h1>
  <p class="sub">Sign in with your Hermes dashboard account.</p>
  {#if app.providers.length > 1}
    <label>
      Sign-in method
      <select bind:value={provider}>
        {#each app.providers as p (p.name)}<option value={p.name}>{p.display_name}</option>{/each}
      </select>
    </label>
  {/if}
  <label>
    Username
    <input bind:value={username} autocomplete="username" autocapitalize="none" required />
  </label>
  <label>
    Password
    <input type="password" bind:value={password} autocomplete="current-password" required />
  </label>
  {#if error || app.authError}<p class="error" role="alert">{error || app.authError}</p>{/if}
  <button class="btn primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
</form>

<style>
  .login { margin: auto; width: 100%; max-width: 380px; padding: 24px 16px; display: flex; flex-direction: column; gap: 14px; }
  .login img { align-self: center; }
  h1 { margin: 0; text-align: center; font-size: 26px; }
  .sub { margin: 0 0 6px; text-align: center; color: var(--text-dim); font-size: 14px; }
  label { display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--text-dim); }
  input, select { background: var(--bg-raised); border: 1px solid var(--border); border-radius: 10px; padding: 12px; min-height: 46px; font-size: 16px; color: var(--text); }
  .error { color: var(--danger); margin: 0; font-size: 14px; }
</style>
