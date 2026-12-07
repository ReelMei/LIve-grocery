import { Check, MapPin, Pencil, Trash } from "lucide-react"
import type { Address } from "../Types"

export type SavedAddress = Omit<Address, "lat" | "lng">

interface AddressCardProps{
    addr: SavedAddress
    disabled: boolean
    onEdit: () => void
    onDelete: () => void
    onDefault: () => void
}

const AddressCard = ({ addr, disabled, onEdit, onDelete, onDefault }: AddressCardProps) => {

  return (
    <div className="max-w-3xl bg-white rounded-2xl p-6 flex flex-wrap gap-2 items-start justify-between">
      {/* Left - Address Data */}
      <div className="flex gap-4">
        <div className="size-10 rounded-xl bg-app-cream flex-center shrink-0">
          <MapPin className="size-4 text-app-green"/>
        </div>
        <div className="">
          <div className="flex items-center gap-2 mb-1">
           <p className="text-sm font-semibold text-app-green">{addr.label}</p>
           {
            addr.isDefault && (
              <span className="flex-center gap-1 px-2.5 py-0.5 text-[10px] font-medium bg-app-green text-white rounded-full">
                <Check className="size-2.5"/> Default
              </span>
            )
           }
          </div>
          <p className="text-sm text-app-text-light">
            {addr.address}, {addr.city}, <br /> {addr.state}, {addr.zip}
          </p>
        </div>
      </div>

       {/* Right - Address Data */}
       <div className="flex items-center gap-1 ">
        {!addr.isDefault && (
          <button disabled={disabled} onClick={onDefault}
            className="px-2 py-1 text-sm text-app-green hover:bg-app-cream rounded-lg disabled:opacity-50">
            Set as default
          </button>
        )}
        <button
        disabled={disabled}
        aria-label={`Edit ${addr.label}`}
        onClick={onEdit}
        className="p-2 text-app-text-light hover:text-app-green hover:bg-app-cream rounded-lg transition-colors">
          <Pencil className="size-4"/>
        </button>

        <button
        disabled={disabled}
        aria-label={`Delete ${addr.label}`}
        onClick={onDelete}
        className="p-2 text-app-text-light hover:text-app-error hover:bg-red-50 rounded-lg transition-colors">
          <Trash className="size-4"/>
        </button>

       </div>
    </div>
  )
}

export default AddressCard
