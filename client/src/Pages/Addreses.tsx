import { useEffect, useRef, useState, type SubmitEvent } from "react"
import { MapPin, Plus } from "lucide-react"
import Loading from "../Components/Loading"
import AddressCard, { type SavedAddress } from "../Components/AddressCard"
import AddressForm, { type AddressInput } from "../Components/AddressForm"
import { useAuth } from "../Context/AuthContext"
import { ApiError, apiRequest, type FieldErrors } from "../api"

type ApiAddress = Omit<SavedAddress, "_id"> & { id: string }
const blankAddress: AddressInput = { label: "", address: "", city: "", state: "", zip: "", isDefault: false }

const Addreses = () => {
  const { state, expireSession } = useAuth()
  const token = state.status === "authenticated" ? state.session.token : undefined
  const [addresses, setAddresses] = useState<SavedAddress[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [refresh, setRefresh] = useState(0)
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<AddressInput>(blankAddress)
  const originalForm = useRef<AddressInput>(blankAddress)
  const submissionKeys = useRef(new Map<string, string>())

  const reload = () => {
    setLoading(true)
    setLoadError("")
    setRefresh((previous) => previous + 1)
  }

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    apiRequest<{ addresses: ApiAddress[] }>("/addresses", { signal: controller.signal }, token)
      .then(({ addresses }) => {
        if (controller.signal.aborted) return
        setAddresses(addresses.map(({ id, ...address }) => ({ ...address, _id: id })))
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) expireSession(token)
        else setLoadError(error instanceof Error ? error.message : "Could not load addresses.")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [token, refresh, expireSession])

  const closeForm = () => {
    setShowForm(false)
    setActionError("")
    setFieldErrors({})
  }

  const openForm = (address?: SavedAddress) => {
    submissionKeys.current.clear()
    setActionError("")
    setFieldErrors({})
    setEditingId(address?._id ?? null)
    originalForm.current = address ? {
      label: address.label,
      address: address.address,
      city: address.city,
      state: address.state,
      zip: address.zip,
      isDefault: address.isDefault,
    } : blankAddress
    setForm(originalForm.current)
    setShowForm(true)
  }

  const save = async (method: "POST" | "PATCH" | "DELETE", id?: string, data?: Partial<AddressInput>) => {
    if (!token || saving) return
    setSaving(true)
    setActionError("")
    setFieldErrors({})
    try {
      const body = data ? JSON.stringify(data) : undefined
      let headers: HeadersInit | undefined
      if (method === "POST" && body !== undefined) {
        let key = submissionKeys.current.get(body)
        if (!key) {
          key = crypto.randomUUID()
          submissionKeys.current.set(body, key)
        }
        headers = { "Idempotency-Key": key }
      }
      await apiRequest(`/addresses${id ? `/${encodeURIComponent(id)}` : ""}`, {
        method,
        body,
        headers,
      }, token)
      closeForm()
      reload()
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          expireSession(token)
          return
        }
        setFieldErrors(error.fieldErrors)
      }
      setActionError(error instanceof Error ? error.message : "Could not save the address change.")
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault()
    if (!editingId) {
      void save("POST", undefined, form)
      return
    }

    const changes = Object.entries(form).filter(([key, value]) =>
      value !== originalForm.current[key as keyof AddressInput],
    )
    if (changes.length === 0) {
      closeForm()
      return
    }
    void save("PATCH", editingId, Object.fromEntries(changes))
  }

  return (
    <div className="min-h-screen bg-app-cream">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-2xl font-semibold text-app-green">My Addresses</h1>
          <button disabled={saving || loading} onClick={() => openForm()}
            className="px-4 py-2 flex gap-2 items-center font-semibold bg-app-green text-white text-sm rounded-xl hover:bg-app-green-light disabled:opacity-50">
            <Plus className="size-4"/> Add Address
          </button>
        </div>

        {showForm && (
          <AddressForm closeForm={closeForm} handleSubmit={handleSubmit} form={form} setForm={setForm}
            editing={editingId !== null} saving={saving} error={actionError} fieldErrors={fieldErrors} />
        )}
        {!showForm && actionError && <p role="alert" className="mb-4 text-app-error">{actionError}</p>}

        {loading ? <Loading /> : loadError ? (
          <div>
            <p role="alert" className="text-app-error">{loadError}</p>
            <button onClick={reload} className="mt-2 font-semibold text-app-green underline">Try again</button>
          </div>
        ) : addresses.length === 0 ? (
          <div className="text-center py-16">
            <MapPin className="size-16 text-app-border mx-auto mb-4"/>
            <h2 className="text-lg font-semibold text-app-green">No saved addresses</h2>
          </div>
        ) : (
          <div className="space-y-4">
            {addresses.map((address) => (
              <AddressCard key={address._id} addr={address} disabled={saving}
                onEdit={() => openForm(address)}
                onDelete={() => void save("DELETE", address._id)}
                onDefault={() => void save("PATCH", address._id, { isDefault: true })} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default Addreses
