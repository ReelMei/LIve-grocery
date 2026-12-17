import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import { MapPinIcon } from "lucide-react";
import { iconsForLeafpad } from "../../assets/assets";
import L from "leaflet";
import { useEffect } from "react";
import "leaflet/dist/leaflet.css";
import type { OrderDetail } from "../../Types";

function MapUpdater({ center }: { center: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
}

export default function LiveMap({
  order,
  liveLocation,
}: {
  order: OrderDetail;
  liveLocation: { lat: number; lng: number } | null;
}) {
  if (
    order.paymentStatus !== "PAID" ||
    order.fulfillmentStatus === "DELIVERED" ||
    order.fulfillmentStatus === "CANCELLED" ||
    order.fulfillmentStatus === "ADMIN_REVIEW"
  ) {
    return null;
  }

  const truckIcon = new L.Icon({
    iconUrl: iconsForLeafpad.truck,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -36],
  });

  const destinationIcon = new L.Icon({
    iconUrl: iconsForLeafpad.destination,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });

  const destLat = order.shippingAddress.lat;
  const destLng = order.shippingAddress.lng;

  return (
    <div className="rounded-2xl overflow-hidden border border-app-border" style={{ height: 280 }}>
      {liveLocation && liveLocation.lat !== 0 ? (
        <MapContainer
          center={[liveLocation.lat, liveLocation.lng]}
          zoom={15}
          style={{ height: "100%", width: "100%" }}
          zoomControl={false}
        >
          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <Marker position={[liveLocation.lat, liveLocation.lng]} icon={truckIcon}>
            <Popup>Delivery Partner</Popup>
          </Marker>
          {destLat != null && destLng != null && (
            <Marker position={[destLat, destLng]} icon={destinationIcon}>
              <Popup>Delivery Address</Popup>
            </Marker>
          )}
          <MapUpdater center={[liveLocation.lat, liveLocation.lng]} />
        </MapContainer>
      ) : destLat != null && destLng != null ? (
        <MapContainer
          center={[destLat, destLng]}
          zoom={15}
          style={{ height: "100%", width: "100%" }}
          zoomControl={false}
        >
          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <Marker position={[destLat, destLng]} icon={destinationIcon}>
            <Popup>Delivery Address</Popup>
          </Marker>
        </MapContainer>
      ) : (
        <div className="h-full bg-app-green/5 flex-center">
          <div className="text-center">
            <MapPinIcon className="size-8 text-app-green/40 mx-auto mb-2" />
            <p className="text-sm text-app-green/50 font-medium">
              Waiting for delivery partner location...
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
