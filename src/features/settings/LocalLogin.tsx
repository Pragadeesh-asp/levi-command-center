import { useState, type ReactNode, type FormEvent } from 'react'

const key = 'levi.local.owner.1'
type Profile = { name:string; salt:string; verifier:string }

async function proof(password:string, salt:string) {
  const coder = new TextEncoder()
  const material = await crypto.subtle.importKey('raw', coder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:coder.encode(salt)}, material, 256)
  return btoa(String.fromCharCode(...new Uint8Array(bits)))
}

export function LocalLogin({ children }: {children:ReactNode}) {
  const [locked,setLocked] = useState(() => !!localStorage.getItem(key))
  if (!locked) return children
  return <main className="content settings-page" style={{maxWidth:490,margin:'10vh auto'}}>
    <ProfileCard unlock={() => setLocked(false)} />
  </main>
}

export function ProfileCard({unlock}:{unlock?:()=>void}) {
  const [profile,setProfile] = useState<Profile|null>(()=>JSON.parse(localStorage.getItem(key) || 'null'))
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name=String(data.get('name')).trim(), password=String(data.get('password'))
    setBusy(true)
    try {
      if(!name || password.length<12) throw Error('Choose a name and a password of at least 12 characters.')
      const salt=profile?.salt || crypto.randomUUID()
      const verifier=await proof(password,salt)
      if(profile){
        if(profile.name!==name||profile.verifier!==verifier)throw Error('Incorrect name or password.')
        if(unlock) unlock()
        else location.reload()
      } else {
        const next={name,salt,verifier}
        localStorage.setItem(key,JSON.stringify(next))
        setProfile(next)
        location.reload()
      }
    }catch(e){setError(e instanceof Error?e.message:'Could not use this profile.')}
    finally{setBusy(false)}
  }
  return <section className="panel settings-card">
    <div className="settings-card-title"><div><h2>{unlock?'Sign in':'Local profile'}</h2>
    <p>Desktop screen lock for this Windows user. It does not encrypt your database. Phone sign-in is separate.</p></div></div>
    {profile && !unlock ? <button type="button" className="button-secondary" onClick={()=>location.reload()}>Lock {profile.name}</button> :
    <form onSubmit={submit}>
      <label className="settings-control">Profile name<input name="name" autoComplete="username" maxLength={48} required /></label>
      <label className="settings-control">Password<input name="password" type="password" minLength={12} maxLength={256} autoComplete={profile?'current-password':'new-password'} required /></label>
      <button className="button-secondary" disabled={busy}>{profile?'Sign in':'Create profile and lock'}</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>
}
