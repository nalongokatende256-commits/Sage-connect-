import React, { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useMap,
} from '@vis.gl/react-google-maps';
import { subscribeActiveLiveLocations } from '../firestoreService';
import {
  CallMode,
  CompanyInfo,
  LiveUserLocation,
  MemberPreferences,
  MemberProfile,
} from '../types';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

interface LiveMapsHubProps {
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  prefs: MemberPreferences;
  onUpdatePrefs: (patch: Partial<MemberPreferences>) => void;
  onToggleSystemSwitch: () => void;
  isGuest?: boolean;
  myCoords: { lat: number; lng: number; accuracy?: number } | null;
  gpsPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  gpsError: string | null;
  onRequestPhoneLocation: () => Promise<void>;
  onOpenPrivateChat: (peerId: string) => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  onSwitchAccount?: () => void;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return 'Live';
  if (meters < 1000) return `${Math.round(meters)} m away`;
  return `${(meters / 1000).toFixed(1)} km away`;
}

function MapCameraController({
  focusTarget,
}: {
  focusTarget: { lat: number; lng: number; zoom?: number; seq: number } | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (!map || !focusTarget) return;
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    if (typeof focusTarget.zoom === 'number') {
      map.setZoom(focusTarget.zoom);
    }
  }, [map, focusTarget]);
  return null;
}

interface PersonMarkerProps {
  person: LiveUserLocation;
  isMe: boolean;
  isLocatedGreen: boolean;
  isInfoOpen: boolean;
  distanceMeters: number | null;
  onSelect: () => void;
  onCloseInfo: () => void;
  onLocateGreen: () => void;
  onMessage?: () => void;
  onVideoCall?: () => void;
}

function PersonMarker({
  person,
  isMe,
  isLocatedGreen,
  isInfoOpen,
  distanceMeters,
  onSelect,
  onCloseInfo,
  onLocateGreen,
  onMessage,
  onVideoCall,
}: PersonMarkerProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const pinColor = isLocatedGreen ? '#10b981' : isMe ? '#2563eb' : person.color || '#4f46e5';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: person.lat, lng: person.lng }}
        onClick={onSelect}
        title={`${person.displayName}${isLocatedGreen ? ' (Located)' : ''}`}
        zIndex={isLocatedGreen ? 999 : isMe ? 500 : 100}
      >
        <div className="relative flex flex-col items-center cursor-pointer select-none">
          {isLocatedGreen && (
            <span className="absolute -inset-2 rounded-full bg-emerald-400/45 animate-ping pointer-events-none" />
          )}

          {isLocatedGreen && (
            <span className="mb-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-extrabold tracking-wide shadow-md border border-white whitespace-nowrap">
              LOCATED
            </span>
          )}

          <div
            className={`relative rounded-full flex items-center justify-center font-extrabold text-white shadow-lg transition-transform ${
              isLocatedGreen
                ? 'w-11 h-11 text-sm ring-4 ring-emerald-400 scale-110 border-2 border-white'
                : 'w-9 h-9 text-xs ring-2 ring-white border-2 border-white'
            }`}
            style={{ backgroundColor: pinColor }}
          >
            {person.initials}
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                isLocatedGreen ? 'bg-emerald-400' : 'bg-emerald-500'
              }`}
            />
          </div>

          <div
            className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] -mt-0.5"
            style={{ borderTopColor: isLocatedGreen ? '#10b981' : '#ffffff' }}
          />

          <span
            className={`mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow border whitespace-nowrap max-w-[120px] truncate ${
              isLocatedGreen
                ? 'bg-emerald-600 text-white border-emerald-200'
                : isMe
                ? 'bg-blue-600 text-white border-white'
                : 'bg-white text-slate-900 border-slate-200'
            }`}
          >
            {isMe ? `${person.displayName} (You)` : person.displayName}
          </span>
        </div>
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow anchor={marker} maxWidth={250} onCloseClick={onCloseInfo}>
          <div className="p-1 text-slate-900 space-y-2 min-w-[190px]">
            <div className="flex items-center gap-2">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                style={{ backgroundColor: isLocatedGreen ? '#10b981' : person.color || '#3b82f6' }}
              >
                {person.initials}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold truncate">
                  {person.displayName} {isMe ? '(You)' : ''}
                </div>
                <div className="text-[10px] font-semibold text-emerald-700">
                  {isMe ? 'Your live GPS location' : formatDistance(distanceMeters)}
                  {typeof person.accuracy === 'number' ? ` · ±${Math.round(person.accuracy)}m` : ''}
                </div>
              </div>
            </div>

            {!isMe && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {!isLocatedGreen && (
                  <button
                    type="button"
                    onClick={onLocateGreen}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Highlight Green
                  </button>
                )}
                {onMessage && (
                  <button
                    type="button"
                    onClick={onMessage}
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-extrabold px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    Message
                  </button>
                )}
                {onVideoCall && (
                  <button
                    type="button"
                    onClick={onVideoCall}
                    className="bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-extrabold px-2.5 py-1.5 rounded-lg cursor-pointer"
                  >
                    <i className="fa-solid fa-video" />
                  </button>
                )}
              </div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export default function LiveMapsHub({
  company,
  currentMember,
  members,
  prefs,
  onUpdatePrefs,
  onToggleSystemSwitch,
  isGuest = false,
  myCoords,
  gpsPermission,
  gpsError,
  onRequestPhoneLocation,
  onOpenPrivateChat,
  onStartCall,
  onSwitchAccount,
}: LiveMapsHubProps) {
  const [liveLocations, setLiveLocations] = useState<LiveUserLocation[]>([]);
  const [subError, setSubError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [locatedUid, setLocatedUid] = useState<string | null>(null);
  const [openInfoUid, setOpenInfoUid] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [requestingGps, setRequestingGps] = useState(false);

  const locationSharing = prefs.locationSharingEnabled ?? true;
  const isActivelySharing = Boolean(
    !isGuest && prefs.systemActive && locationSharing && gpsPermission === 'granted' && myCoords
  );

  // Subscribe to all users with System On + Phone Location ON
  useEffect(() => {
    if (isGuest) {
      setLiveLocations([]);
      return;
    }
    const unsub = subscribeActiveLiveLocations(
      (items) => {
        setLiveLocations(items);
        setSubError(null);
      },
      (err) => setSubError(err)
    );
    return unsub;
  }, [isGuest]);

  // If the located person removes their location / turns System Off, clear green target cleanly
  useEffect(() => {
    if (!locatedUid) return;
    if (locatedUid === currentMember.id) return;
    const stillVisible = liveLocations.some((u) => u.uid === locatedUid);
    if (!stillVisible) {
      setLocatedUid(null);
      if (openInfoUid === locatedUid) setOpenInfoUid(null);
      setNotice('That person removed their location or turned System Off.');
    }
  }, [liveLocations, locatedUid, openInfoUid, currentMember.id]);

  // Merge my local coordinates if I am sharing (or previewing locally)
  const combinedPeople = useMemo(() => {
    const map = new Map<string, LiveUserLocation>();
    for (const item of liveLocations) {
      map.set(item.uid, item);
    }
    if (myCoords && (isGuest || (prefs.systemActive && locationSharing))) {
      map.set(currentMember.id, {
        uid: currentMember.id,
        displayName: currentMember.fullName,
        initials: currentMember.initials,
        color: currentMember.color || '#2563eb',
        orgId: company.id,
        lat: myCoords.lat,
        lng: myCoords.lng,
        accuracy: myCoords.accuracy,
        systemActive: true,
        updatedAt: new Date().toISOString(),
      });
    }
    return Array.from(map.values());
  }, [liveLocations, myCoords, isGuest, prefs.systemActive, locationSharing, currentMember, company.id]);

  const sortedPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = combinedPeople
      .map((p) => {
        const dist =
          myCoords && p.uid !== currentMember.id
            ? haversineMeters(myCoords.lat, myCoords.lng, p.lat, p.lng)
            : null;
        return { person: p, distanceMeters: dist };
      })
      .filter(({ person }) => {
        if (!q) return true;
        return (
          person.displayName.toLowerCase().includes(q) ||
          person.initials.toLowerCase().includes(q)
        );
      });

    list.sort((a, b) => {
      if (a.person.uid === locatedUid) return -1;
      if (b.person.uid === locatedUid) return 1;
      if (a.person.uid === currentMember.id) return 1;
      if (b.person.uid === currentMember.id) return -1;
      if (a.distanceMeters !== null && b.distanceMeters !== null) {
        return a.distanceMeters - b.distanceMeters;
      }
      return a.person.displayName.localeCompare(b.person.displayName);
    });
    return list;
  }, [combinedPeople, myCoords, currentMember.id, searchQuery, locatedUid]);

  const nearbyOthersCount = combinedPeople.filter((p) => p.uid !== currentMember.id).length;

  const initialCenter = useMemo(() => {
    if (myCoords) return { lat: myCoords.lat, lng: myCoords.lng };
    if (liveLocations[0]) return { lat: liveLocations[0].lat, lng: liveLocations[0].lng };
    return { lat: 0.3476, lng: 32.5825 }; // Default sensible center if GPS not yet permitted
  }, [myCoords, liveLocations]);

  const locatePerson = (target: LiveUserLocation) => {
    setLocatedUid(target.uid);
    setOpenInfoUid(target.uid);
    setNotice(null);
    setFocusTarget({ lat: target.lat, lng: target.lng, zoom: 16, seq: Date.now() });
  };

  const handleSearchLocate = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      setLocatedUid(null);
      return;
    }
    const others = sortedPeople.filter((x) => x.person.uid !== currentMember.id);
    const match = others[0]?.person || sortedPeople[0]?.person;
    if (match) {
      locatePerson(match);
    } else {
      setNotice(`No visible Sage Connect person matched "${searchQuery.trim()}". They may have System Off or Location Off.`);
    }
  };

  const handleEnableLocationClick = async () => {
    setRequestingGps(true);
    setNotice(null);
    try {
      onUpdatePrefs({ locationSharingEnabled: true });
      await onRequestPhoneLocation();
    } finally {
      setRequestingGps(false);
    }
  };

  const toMemberProfile = (loc: LiveUserLocation): MemberProfile => {
    const existing = members.find((m) => m.id === loc.uid);
    if (existing) return existing;
    return {
      id: loc.uid,
      companyId: loc.orgId || '',
      fullName: loc.displayName,
      loginId: loc.uid,
      role: 'Member',
      position: 'Nearby User',
      presence: 'online',
      initials: loc.initials,
      color: loc.color,
      createdAt: loc.updatedAt,
    };
  };

  return (
    <div className="space-y-3">
      {/* Live System On + Phone Location Controls */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isActivelySharing ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span>
                {isGuest
                  ? 'Guest Preview Map'
                  : isActivelySharing
                  ? 'Live Location Visible'
                  : 'Your Location is Hidden'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {isGuest
                ? 'Sign in to broadcast your live location and find nearby Sage Connect people.'
                : !prefs.systemActive
                ? 'System is in Standby — turn System On to share & appear on maps.'
                : !locationSharing
                ? 'You removed your location pin. Turn Location Sharing On to reappear.'
                : gpsPermission !== 'granted'
                ? 'Press "Allow Phone Location" to turn on your phone GPS.'
                : `Sharing live GPS · ${nearbyOthersCount} nearby ${nearbyOthersCount === 1 ? 'person' : 'people'} visible`}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSystemSwitch}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                prefs.systemActive
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {prefs.systemActive ? 'System: ON' : 'System: OFF'}
            </button>

            {!isGuest && (
              <button
                type="button"
                onClick={() => onUpdatePrefs({ locationSharingEnabled: !locationSharing })}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                  locationSharing
                    ? 'bg-blue-600 text-white'
                    : 'bg-rose-100 text-rose-700'
                }`}
              >
                {locationSharing ? 'Pin: Visible' : 'Pin: Removed'}
              </button>
            )}
          </div>
        </div>

        {/* Explicit One-Tap Phone Location Permission Button */}
        {(gpsPermission !== 'granted' || !myCoords) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
            <div className="text-[11px] text-amber-950 font-semibold min-w-0">
              <i className="fa-solid fa-location-crosshairs text-amber-600 mr-1.5" />
              {gpsPermission === 'denied'
                ? 'Phone location is blocked in browser settings. Enable Location & press Retry.'
                : 'Turn on Phone Location to see people near you accurately.'}
            </div>
            <button
              type="button"
              disabled={requestingGps}
              onClick={() => void handleEnableLocationClick()}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-extrabold px-3 py-1.5 rounded-xl shrink-0 cursor-pointer"
            >
              {requestingGps ? 'Locating...' : 'Allow Phone Location'}
            </button>
          </div>
        )}

        {isGuest && onSwitchAccount && (
          <button
            type="button"
            onClick={onSwitchAccount}
            className="w-full bg-slate-900 text-white text-xs font-extrabold py-2 rounded-xl cursor-pointer"
          >
            Sign In to See &amp; Share Live Locations
          </button>
        )}

        {gpsError && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-semibold">
            {gpsError}
          </div>
        )}
        {subError && (
          <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-semibold">
            {subError}
          </div>
        )}
      </div>

      {/* Search Bar Inside Maps Part */}
      <form onSubmit={handleSearchLocate} className="flex gap-1.5">
        <div className="relative flex-1 min-w-0">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search person by name to locate (turns green)..."
            aria-label="Search person on map"
            className="w-full bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-xs outline-none focus:border-emerald-500"
          />
        </div>
        <button
          type="submit"
          className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl cursor-pointer shrink-0"
        >
          Locate
        </button>
        {locatedUid && (
          <button
            type="button"
            onClick={() => {
              setLocatedUid(null);
              setOpenInfoUid(null);
              setSearchQuery('');
            }}
            className="bg-slate-200 text-slate-700 text-xs font-bold px-2.5 py-2 rounded-xl cursor-pointer shrink-0"
          >
            Clear
          </button>
        )}
      </form>

      {notice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold px-3 py-2 rounded-xl flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-bold cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Interactive Google Map Canvas */}
      <div className="relative w-full h-[50vh] min-h-[320px] rounded-2xl overflow-hidden border border-slate-300 shadow-sm bg-slate-100">
        {!MAPS_API_KEY ? (
          <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center gap-2 text-slate-600">
            <i className="fa-solid fa-map-location-dot text-3xl text-emerald-600" />
            <div className="text-xs font-extrabold text-slate-900">Google Maps API Key Not Found</div>
            <p className="text-[11px] max-w-xs">
              Refresh the app or check your Maps key secret (`VITE_GOOGLE_MAPS_API_KEY`) to display the interactive live map.
            </p>
          </div>
        ) : (
          <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']}>
            <GoogleMap
              mapId="DEMO_MAP_ID"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              defaultCenter={initialCenter}
              defaultZoom={myCoords ? 14 : 4}
              gestureHandling="greedy"
              disableDefaultUI={false}
            >
              <MapCameraController focusTarget={focusTarget} />

              {combinedPeople.map((person) => (
                <PersonMarker
                  key={person.uid}
                  person={person}
                  isMe={person.uid === currentMember.id}
                  isLocatedGreen={person.uid === locatedUid}
                  isInfoOpen={openInfoUid === person.uid}
                  distanceMeters={
                    myCoords && person.uid !== currentMember.id
                      ? haversineMeters(myCoords.lat, myCoords.lng, person.lat, person.lng)
                      : null
                  }
                  onSelect={() => {
                    setOpenInfoUid(person.uid);
                    if (person.uid !== currentMember.id) {
                      setLocatedUid(person.uid);
                    }
                  }}
                  onCloseInfo={() => setOpenInfoUid(null)}
                  onLocateGreen={() => locatePerson(person)}
                  onMessage={
                    person.uid !== currentMember.id ? () => onOpenPrivateChat(person.uid) : undefined
                  }
                  onVideoCall={
                    person.uid !== currentMember.id && onStartCall
                      ? () => onStartCall(toMemberProfile(person), 'video')
                      : undefined
                  }
                />
              ))}
            </GoogleMap>
          </APIProvider>
        )}

        {/* Recenter on Me Floating Button */}
        {myCoords && (
          <button
            type="button"
            onClick={() =>
              setFocusTarget({ lat: myCoords.lat, lng: myCoords.lng, zoom: 15, seq: Date.now() })
            }
            className="absolute bottom-3 left-3 bg-white hover:bg-slate-50 text-slate-900 border border-slate-300 text-[11px] font-extrabold px-3 py-1.5 rounded-full shadow-md cursor-pointer flex items-center gap-1.5"
          >
            <i className="fa-solid fa-crosshairs text-blue-600" />
            <span>My Location</span>
          </button>
        )}
      </div>

      {/* Live People Near You List */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-extrabold text-slate-900">
            Active People on Map ({sortedPeople.length})
          </div>
          <span className="text-[10px] font-bold text-emerald-700">
            System On + GPS Active
          </span>
        </div>

        {sortedPeople.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            No one is currently sharing their live location near you. Turn <strong>System On</strong> and press <strong>Allow Phone Location</strong> to appear on the map.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {sortedPeople.map(({ person, distanceMeters }) => {
              const isMe = person.uid === currentMember.id;
              const isGreen = person.uid === locatedUid;
              return (
                <div
                  key={person.uid}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition ${
                    isGreen
                      ? 'bg-emerald-50 border-emerald-400 shadow-sm'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0 ${
                        isGreen ? 'ring-2 ring-emerald-500' : ''
                      }`}
                      style={{ backgroundColor: isGreen ? '#10b981' : person.color || '#3b82f6' }}
                    >
                      {person.initials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {person.displayName} {isMe ? '(You)' : ''}
                        </span>
                        {isGreen && (
                          <span className="text-[9px] font-extrabold bg-emerald-600 text-white px-1.5 py-0.5 rounded-full shrink-0">
                            GREEN
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {isMe ? 'Your current GPS coordinates' : formatDistance(distanceMeters)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => locatePerson(person)}
                      className={`px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold cursor-pointer ${
                        isGreen
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                      }`}
                    >
                      <i className="fa-solid fa-location-dot mr-1" />
                      {isGreen ? 'Located' : 'Locate'}
                    </button>
                    {!isMe && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenPrivateChat(person.uid)}
                          title="Message"
                          className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 text-xs flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-comment" />
                        </button>
                        {onStartCall && (
                          <button
                            type="button"
                            onClick={() => onStartCall(toMemberProfile(person), 'video')}
                            title="Video Call"
                            className="w-7 h-7 rounded-lg bg-slate-900 text-white text-xs flex items-center justify-center cursor-pointer"
                          >
                            <i className="fa-solid fa-video" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
