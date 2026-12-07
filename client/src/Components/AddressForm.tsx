import { X } from "lucide-react"
import { useEffect, useRef, type SubmitEventHandler } from "react"
import type { FieldErrors } from "../api"
import type { Address } from "../Types"

export type AddressInput = Pick<Address, "label" | "address" | "city" | "state" | "zip" | "isDefault">

interface AddressFormProps {
  closeForm: () => void
  handleSubmit: SubmitEventHandler<HTMLFormElement>
  form: AddressInput
  setForm: (address: AddressInput) => void
  editing: boolean
  saving: boolean
  error: string
  fieldErrors: FieldErrors
}

const fields = [
  ["label", "Label", "off"],
  ["address", "Street address", "street-address"],
  ["city", "City", "address-level2"],
  ["state", "State", "address-level1"],
  ["zip", "Zip code", "postal-code"],
] as const

const AddressForm = ({ closeForm, handleSubmit, form, setForm, editing, saving, error, fieldErrors }: AddressFormProps) => {
  const dialog = useRef<HTMLDialogElement>(null)
  const firstField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    firstField.current?.focus()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} aria-labelledby="address-form-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) closeForm() }}
      onClick={(event) => { if (event.target === event.currentTarget && !saving) closeForm() }}
      className="m-auto max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white backdrop:bg-black/40">
      <form onSubmit={handleSubmit} className="p-6 animate-fade-in">
        <div className="flex items-center justify-between mb-5">
          <h2 id="address-form-title" className="text-lg font-semibold text-app-green">
            {editing ? "Edit Address" : "Add Address"}
          </h2>
          <button type="button" aria-label="Close address form" disabled={saving} onClick={closeForm}
            className="p-2 hover:bg-app-cream rounded-lg">
            <X className="size-5"/>
          </button>
        </div>

        <fieldset disabled={saving} className="grid grid-cols-2 gap-3">
          {fields.map(([key, label, autocomplete]) => (
            <label key={key} className={key === "label" || key === "address" ? "col-span-2" : undefined}>
              <span className="block text-sm font-medium text-app-green mb-1.5">{label}</span>
              <input ref={key === "label" ? firstField : undefined}
                type="text" required autoComplete={autocomplete} value={form[key]}
                aria-invalid={Boolean(fieldErrors[key])}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none" />
              {fieldErrors[key] && <span className="text-sm text-app-error">{fieldErrors[key]?.join(" ")}</span>}
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm text-app-text">
            <input type="checkbox" checked={form.isDefault}
              onChange={(event) => setForm({ ...form, isDefault: event.target.checked })} />
            Set as default address
          </label>
        </fieldset>

        {error && <p role="alert" className="mt-4 text-sm text-app-error">{fieldErrors.form?.join(" ") || error}</p>}
        <button type="submit" disabled={saving}
          className="mt-6 w-full p-3 bg-app-green text-white font-semibold rounded-xl hover:bg-app-green-light disabled:opacity-50">
          {saving ? "Savingâ€¦" : "Save Address"}
        </button>
      </form>
    </dialog>
  )
}

export default AddressForm
