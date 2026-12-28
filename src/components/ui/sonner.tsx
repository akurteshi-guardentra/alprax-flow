import { useTheme } from "next-themes"
import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      style={{ fontFamily: "Parkinsans, system-ui, sans-serif" }}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:!rounded-[26px] group-[.toaster]:!border-0 group-[.toaster]:!bg-app-ink group-[.toaster]:!text-app-card group-[.toaster]:!shadow-lg group-[.toaster]:!text-[15px] group-[.toaster]:!font-semibold",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
