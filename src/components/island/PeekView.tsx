interface PeekViewProps {
  accentColor: string;
}

export function PeekView({ accentColor }: PeekViewProps) {
  return (
    <div
      className="h-full w-full rounded-full"
      style={{
        background: `linear-gradient(90deg, rgba(255,255,255,0.45) 0%, ${accentColor}E6 50%, rgba(255,255,255,0.45) 100%)`,
      }}
    />
  );
}
