import { expect, test, vi } from 'vitest'

import { redialLocalGateway } from './local-gateway'

test('an unsafe control path surfaces without forgetting and re-ensuring the same owner', async () => {
  const failure = new Error('Unsafe gateway control path')
  const ensure = vi.fn(async () => 'owner')
  const forget = vi.fn()
  const use = vi.fn(async () => { throw failure })

  await expect(redialLocalGateway({ ensure, forget, use })).rejects.toBe(failure)
  expect(ensure).toHaveBeenCalledOnce()
  expect(use).toHaveBeenCalledOnce()
  expect(forget).not.toHaveBeenCalled()
})

test.each(['Gateway ticket control socket missing', 'Invalid gateway control pointer', 'Noncanonical gateway profile'])(
  'a stale %s still refreshes its endpoint once', async message => {
    const ensure = vi.fn(async () => 'owner')
    const forget = vi.fn()
    const use = vi.fn().mockRejectedValueOnce(new Error(message)).mockResolvedValue('fresh ticket')

    await expect(redialLocalGateway({ ensure, forget, use })).resolves.toBe('fresh ticket')
    expect(ensure).toHaveBeenCalledTimes(2)
    expect(forget).toHaveBeenCalledOnce()
  }
)

// The unsafe refusal is not stale, so nothing re-ensures past it: it must name the path and the
// repair (like the group-writable home's `chmod g-w`), never the bare 'Unsafe gateway control path'.
test.skipIf(process.platform === 'win32')('each unsafe control-path refusal names the path and the command that repairs it', async () => {
  const fs = await import('node:fs/promises')
  const path = await import('node:path')
  const { isStaleLocalGatewayError, mintLocalGatewayTicket, privateNode } = await import('./local-gateway')
  const { shortSocketTmpDir } = await import('./local-gateway.test-helpers')
  const home = await shortSocketTmpDir('desktop-unsafe-msg-')
  const endpoint = (profile_id: string) => ({ profile_id, instance_id: 'owner', authority_epoch: 1, runtime_protocol: 1, api_origin: 'http://127.0.0.1:1234', capabilities: ['session-authority-v1'], supervisor: 'none' })

  const failure = async (profile_id = home) => {
    const error = await mintLocalGatewayTicket(endpoint(profile_id)).catch(e => e)
    expect(isStaleLocalGatewayError(error)).toBe(false)

    return error.message
  }

  const sock = path.join(home, 'gateway.sock')
  const pointer = path.join(home, 'gateway.sock.path')

  try {
    await fs.chmod(home, 0o757)
    expect(await failure()).toBe(`Unsafe gateway control path: profile home '${home}' is writable by other users (mode 757): run chmod o-w '${home}'`)

    await fs.chmod(home, 0o775)
    expect(await failure()).toBe(`Unsafe gateway control path: profile home is group-writable and this Desktop cannot verify the group is private: run chmod g-w '${home}'`)

    await fs.chmod(home, 0o700)
    await fs.writeFile(sock, '', { mode: 0o600 })
    expect(await failure()).toBe(`Unsafe gateway control path: '${sock}' should be a socket but is a regular file: remove it, then run hermes gateway restart`)

    await fs.rm(sock)
    await fs.writeFile(pointer, '/nowhere/control.sock\n')
    await fs.chmod(pointer, 0o644)
    expect(await failure()).toBe(`Unsafe gateway control path: '${pointer}' is accessible to other users (mode 644): run chmod go-rwx '${pointer}'`)

    // Container roots can belong to the current uid. Model a foreign-owned home explicitly.
    const native = (await import('node:fs/promises')).default
    const foreignUid = process.getuid?.() === 0 ? 1 : 0
    const foreign = Object.assign(await native.lstat(home), { uid: foreignUid })
    const stat = vi.spyOn(native, 'lstat').mockResolvedValueOnce(foreign as never)
    try {
      await expect(privateNode(home, 'home')).rejects.toThrow(`Unsafe gateway control path: '${home}' is owned by uid ${foreignUid}, not this user (uid ${process.getuid?.()}): run sudo chown ${process.getuid?.()} '${home}'`)
    } finally {
      stat.mockRestore()
    }
  } finally {
    await fs.chmod(home, 0o700)
    await fs.rm(home, { recursive: true, force: true })
  }
})

test.skipIf(process.platform === 'win32')('only a private pointer can replace a shared direct socket', async () => {
  const { default: fs } = await import('node:fs/promises')
  const { createHash } = await import('node:crypto')
  const { resolveControlSocket } = await import('./local-gateway')
  const home = '/tmp/profile'
  const directory = '/tmp/hermes-gw-' + createHash('sha256').update(home).digest('hex').slice(0, 16)
  const target = directory + '/control.sock'
  let pointerMode = 0o600
  const stat = vi.spyOn(fs, 'lstat').mockImplementation(async file => ({
    uid: process.getuid?.(),
    mode: file === home + '/gateway.sock' ? 0o660 : file === home + '/gateway.sock.path' ? pointerMode : 0o600,
    isFile: () => file === home + '/gateway.sock.path',
    isDirectory: () => file === directory,
    isSocket: () => file === target || file === home + '/gateway.sock'
  }) as never)
  const read = vi.spyOn(fs, 'readFile').mockResolvedValue(target)
  try {
    await expect(resolveControlSocket(home)).resolves.toBe(target)
    pointerMode = 0o644
    await expect(resolveControlSocket(home)).rejects.toThrow('accessible to other users')
  } finally {
    stat.mockRestore()
    read.mockRestore()
  }
})
